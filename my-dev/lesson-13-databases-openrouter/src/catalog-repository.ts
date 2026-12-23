import type { Pool } from "pg";
import pgvector from "pgvector";
import { z } from "zod";
import {
  inventorySummarySchema,
  LESSON13_MAX_RESULTS,
  productIdSchema,
  productViewSchema,
  semanticProductViewSchema,
  type CategorySearchInput,
  type CatalogEmbeddingModel,
  type InventorySummary,
  type InventorySummaryInput,
  type ProductView,
  type SemanticProductView,
  type SemanticSearchInput,
  type StockUpdateInput,
  type StockUpdateResult,
} from "./catalog-contracts.js";
import { embeddingVectorSchema } from "./catalog-embeddings.js";

export interface CatalogRepository {
  findProductById(tenantId: string, productId: string): Promise<ProductView | null>;
  getProductsByCategory(tenantId: string, input: CategorySearchInput): Promise<ProductView[]>;
  searchProducts(
    tenantId: string,
    embedding: readonly number[],
    input: SemanticSearchInput,
    embeddingModel: CatalogEmbeddingModel,
  ): Promise<SemanticProductView[]>;
  getInventorySummary(tenantId: string, input: InventorySummaryInput): Promise<InventorySummary>;
  updateProductStock(tenantId: string, input: StockUpdateInput): Promise<StockUpdateResult | null>;
}

const missingEmbeddingProductSchema = z
  .object({
    id: productIdSchema,
    name: z.string(),
    description: z.string(),
  })
  .strict();

const stockRowSchema = z
  .object({
    id: productIdSchema,
    stock: z.number().int().nonnegative(),
  })
  .strict();

export type MissingEmbeddingProduct = z.infer<typeof missingEmbeddingProductSchema>;

export class PostgresCatalogRepository implements CatalogRepository {
  public constructor(
    private readonly readPool: Pool,
    private readonly writePool: Pool,
  ) {}

  public async findProductById(tenantId: string, productId: string): Promise<ProductView | null> {
    const result = await this.readPool.query<ProductView>(
      `SELECT id,
              name,
              description,
              category,
              price_cents AS "priceCents",
              stock
       FROM products
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, productId],
    );

    const row = result.rows[0];
    return row === undefined ? null : productViewSchema.parse(row);
  }

  public async getProductsByCategory(
    tenantId: string,
    input: CategorySearchInput,
  ): Promise<ProductView[]> {
    const boundedLimit = boundLimit(input.limit);
    const result = await this.readPool.query<ProductView>(
      `SELECT id,
              name,
              description,
              category,
              price_cents AS "priceCents",
              stock
       FROM products
       WHERE tenant_id = $1
         AND category = $2
         AND stock > 0
       ORDER BY name ASC, id ASC
       LIMIT $3`,
      [tenantId, input.category, boundedLimit],
    );

    return z.array(productViewSchema).parse(result.rows);
  }

  public async searchProducts(
    tenantId: string,
    embedding: readonly number[],
    input: SemanticSearchInput,
    embeddingModel: CatalogEmbeddingModel,
  ): Promise<SemanticProductView[]> {
    const parsedEmbedding = embeddingVectorSchema.parse(embedding);
    const vector = pgvector.toSql(parsedEmbedding);
    const boundedLimit = boundLimit(input.limit);
    const result = await this.readPool.query<SemanticProductView>(
      `SELECT id,
              name,
              description,
              category,
              price_cents AS "priceCents",
              stock,
              (embedding <=> $1::vector)::float8 AS distance,
              (1 - (embedding <=> $1::vector))::float8 AS similarity
       FROM products
       WHERE tenant_id = $2
         AND embedding IS NOT NULL
         AND embedding_model = $3
         AND ($4::text IS NULL OR category = $4)
         AND ($5::integer IS NULL OR price_cents <= $5)
         AND ($6::boolean = false OR stock > 0)
       ORDER BY embedding <=> $1::vector ASC, id ASC
       LIMIT $7`,
      [
        vector,
        tenantId,
        embeddingModel,
        input.category ?? null,
        input.maxPriceCents ?? null,
        input.inStockOnly,
        boundedLimit,
      ],
    );

    return z.array(semanticProductViewSchema).parse(result.rows);
  }

  public async getInventorySummary(
    tenantId: string,
    input: InventorySummaryInput,
  ): Promise<InventorySummary> {
    const result = await this.readPool.query<InventorySummary>(
      `SELECT COUNT(*)::integer AS "productCount",
              COALESCE(SUM(stock), 0)::integer AS "totalStock",
              COALESCE(ROUND(AVG(price_cents)), 0)::integer AS "averagePriceCents"
       FROM products
       WHERE tenant_id = $1
         AND ($2::text IS NULL OR category = $2)`,
      [tenantId, input.category ?? null],
    );

    return inventorySummarySchema.parse(result.rows[0]);
  }

  public async updateProductStock(
    tenantId: string,
    input: StockUpdateInput,
  ): Promise<StockUpdateResult | null> {
    const client = await this.writePool.connect();

    try {
      await client.query("BEGIN");
      const current = await client.query<{ id: string; stock: number }>(
        `SELECT id, stock
         FROM products
         WHERE tenant_id = $1 AND id = $2
         FOR UPDATE`,
        [tenantId, input.productId],
      );
      const currentCandidate = current.rows[0];

      if (currentCandidate === undefined) {
        await client.query("ROLLBACK");
        return null;
      }

      const currentRow = stockRowSchema.parse(currentCandidate);

      const updated = await client.query<{ id: string; stock: number }>(
        `UPDATE products
         SET stock = $1,
             updated_at = clock_timestamp()
         WHERE tenant_id = $2 AND id = $3
         RETURNING id, stock`,
        [input.stock, tenantId, input.productId],
      );
      const updatedCandidate = updated.rows[0];

      if (updatedCandidate === undefined) {
        throw new Error("Оновлення stock не повернуло запис.");
      }

      const updatedRow = stockRowSchema.parse(updatedCandidate);

      await client.query("COMMIT");
      return {
        productId: updatedRow.id,
        previousStock: currentRow.stock,
        stock: updatedRow.stock,
      };
    } catch (error: unknown) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Первинна помилка є важливішою за помилку best-effort rollback.
      }

      throw error;
    } finally {
      client.release();
    }
  }
}

export class PostgresCatalogEmbeddingStore {
  public constructor(private readonly adminPool: Pool) {}

  public async findProductsForEmbedding(
    embeddingModel: CatalogEmbeddingModel,
  ): Promise<MissingEmbeddingProduct[]> {
    const result = await this.adminPool.query<MissingEmbeddingProduct>(
      `SELECT id, name, description
       FROM products
       WHERE embedding IS NULL
          OR embedding_model IS DISTINCT FROM $1
       ORDER BY id ASC`,
      [embeddingModel],
    );

    return z.array(missingEmbeddingProductSchema).parse(result.rows);
  }

  public async saveEmbedding(
    productId: string,
    embedding: readonly number[],
    embeddingModel: CatalogEmbeddingModel,
  ): Promise<void> {
    const parsedProductId = productIdSchema.parse(productId);
    const parsedEmbedding = embeddingVectorSchema.parse(embedding);
    const result = await this.adminPool.query(
      `UPDATE products
       SET embedding = $1::vector,
           embedding_model = $2,
           updated_at = clock_timestamp()
       WHERE id = $3`,
      [pgvector.toSql(parsedEmbedding), embeddingModel, parsedProductId],
    );

    if (result.rowCount !== 1) {
      throw new Error("Товар для збереження embedding не знайдено.");
    }
  }
}

function boundLimit(limit: number): number {
  return Math.min(Math.max(Math.trunc(limit), 1), LESSON13_MAX_RESULTS);
}
