import { z } from "zod";
import { actorIdSchema, tenantIdSchema } from "./security.js";

export const LESSON13_MAX_RESULTS = 20;
/** OpenRouter's OpenAI-compatible embeddings model used by seed and demo. */
export const LESSON13_EMBEDDING_MODEL = "openai/text-embedding-3-small" as const;
/** Synthetic model identity used by deterministic, offline-only catalog vectors. */
export const LESSON13_OFFLINE_EMBEDDING_MODEL =
  "lesson-13-openrouter-offline-embedding-v1" as const;
export const LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS = 1536;

export type CatalogEmbeddingModel =
  typeof LESSON13_EMBEDDING_MODEL | typeof LESSON13_OFFLINE_EMBEDDING_MODEL;

export const productIdSchema = z.string().regex(/^product-[a-z0-9]+(?:-[a-z0-9]+)*$/u);

export const catalogPermissionSchema = z.enum(["catalog:read", "catalog:write"]);

export const catalogAuthContextSchema = z
  .object({
    actorUserId: actorIdSchema,
    tenantId: tenantIdSchema,
    permissions: z.array(catalogPermissionSchema).readonly(),
  })
  .strict();

export const categorySearchInputSchema = z
  .object({
    category: z.string().trim().min(1).max(100),
    limit: z.number().int().min(1).max(LESSON13_MAX_RESULTS).default(10),
  })
  .strict();

export const semanticSearchInputSchema = z
  .object({
    query: z.string().trim().min(1).max(500),
    category: z.string().trim().min(1).max(100).optional(),
    maxPriceCents: z.number().int().min(0).optional(),
    inStockOnly: z.boolean().default(true),
    limit: z.number().int().min(1).max(LESSON13_MAX_RESULTS).default(5),
  })
  .strict();

export const inventorySummaryInputSchema = z
  .object({
    category: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

export const stockUpdateInputSchema = z
  .object({
    productId: productIdSchema,
    stock: z.number().int().min(0).max(1_000_000),
    reason: z.string().trim().min(5).max(300),
  })
  .strict();

export const catalogToolNameSchema = z.enum([
  "get_products_by_category",
  "search_products_semantically",
  "get_inventory_summary",
  "update_product_stock",
]);

export const productViewSchema = z
  .object({
    id: productIdSchema,
    name: z.string(),
    description: z.string(),
    category: z.string(),
    priceCents: z.number().int().nonnegative(),
    stock: z.number().int().nonnegative(),
  })
  .strict();

export const semanticProductViewSchema = productViewSchema.extend({
  distance: z.number().finite().nonnegative(),
  similarity: z.number().finite(),
});

export const inventorySummarySchema = z
  .object({
    productCount: z.number().int().nonnegative(),
    totalStock: z.number().int().nonnegative(),
    averagePriceCents: z.number().int().nonnegative(),
  })
  .strict();

export type CatalogPermission = z.infer<typeof catalogPermissionSchema>;
export type CatalogAuthContext = z.infer<typeof catalogAuthContextSchema>;
export type CategorySearchInput = z.infer<typeof categorySearchInputSchema>;
export type SemanticSearchInput = z.infer<typeof semanticSearchInputSchema>;
export type InventorySummaryInput = z.infer<typeof inventorySummaryInputSchema>;
export type StockUpdateInput = z.infer<typeof stockUpdateInputSchema>;
export type CatalogToolName = z.infer<typeof catalogToolNameSchema>;
export type ProductView = z.infer<typeof productViewSchema>;
export type SemanticProductView = z.infer<typeof semanticProductViewSchema>;
export type InventorySummary = z.infer<typeof inventorySummarySchema>;

export interface StockUpdateResult {
  productId: string;
  previousStock: number;
  stock: number;
}
