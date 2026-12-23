import { FakeToolCallingModel } from "langchain";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { InMemorySecurityAuditLog } from "../src/security.js";
import { SecuredCatalogAgent } from "../src/catalog-agent.js";
import {
  PostgresCatalogEmbeddingStore,
  PostgresCatalogRepository,
} from "../src/catalog-repository.js";
import {
  LESSON13_EMBEDDING_MODEL,
  LESSON13_OFFLINE_EMBEDDING_MODEL,
} from "../src/catalog-contracts.js";
import {
  closeCatalogPools,
  createCatalogPools,
  verifyCatalogConnections,
  type CatalogPools,
} from "../src/catalog-database.js";
import { loadLesson13DatabaseEnv } from "../src/catalog-database-env.js";
import type { EmbeddingProvider } from "../src/catalog-embeddings.js";
import { DeterministicEmbeddingProvider } from "../src/testing/deterministic-embeddings.js";
import { resetDeterministicCatalog } from "../src/testing/catalog-database-fixture.js";
import { seedCatalogEmbeddings } from "../src/catalog-seed-embeddings.js";

describe("PostgreSQL + pgvector catalog integration (OpenRouter)", () => {
  let pools: CatalogPools;
  let repository: PostgresCatalogRepository;
  const embeddings = new DeterministicEmbeddingProvider();

  beforeAll(async () => {
    const env = loadLesson13DatabaseEnv(process.env, () => undefined);
    pools = createCatalogPools({
      adminUrl: env.LESSON13_OPENROUTER_ADMIN_DATABASE_URL,
      readUrl: env.LESSON13_OPENROUTER_READ_DATABASE_URL,
      writeUrl: env.LESSON13_OPENROUTER_WRITE_DATABASE_URL,
    });
    repository = new PostgresCatalogRepository(pools.readPool, pools.writePool);
    await verifyCatalogConnections(pools);
  });

  beforeEach(async () => {
    await resetDeterministicCatalog(pools.adminPool);
  });

  afterAll(async () => {
    await closeCatalogPools(pools);
  });

  it("створює pgvector-схему, vector(1536) і розділені ролі", async () => {
    const extension = await pools.adminPool.query<{ extversion: string }>(
      "SELECT extversion FROM pg_extension WHERE extname = 'vector'",
    );
    const dimensions = await pools.adminPool.query<{ dimensions: number }>(
      `SELECT vector_dims(embedding)::integer AS dimensions
       FROM products
       WHERE embedding IS NOT NULL
       LIMIT 1`,
    );
    const connections = await verifyCatalogConnections(pools);
    const readOnlySetting = await pools.readPool.query<{
      default_transaction_read_only: string;
    }>("SHOW default_transaction_read_only");
    const timeoutSetting = await pools.readPool.query<{ statement_timeout: string }>(
      "SHOW statement_timeout",
    );

    expect(extension.rows[0]?.extversion).toBe("0.8.5");
    expect(dimensions.rows[0]?.dimensions).toBe(1536);
    expect(connections).toEqual({
      adminUser: "course_admin",
      readUser: "catalog_reader",
      writeUser: "catalog_writer",
    });
    expect(readOnlySetting.rows[0]?.default_transaction_read_only).toBe("on");
    expect(timeoutSetting.rows[0]?.statement_timeout).toBe("3s");
  });

  it("зберігає точний embedding-space id і відхиляє несумісний model tag", async () => {
    const models = await pools.adminPool.query<{ embedding_model: string }>(
      "SELECT DISTINCT embedding_model FROM products WHERE embedding IS NOT NULL",
    );

    expect(models.rows.map((row) => row.embedding_model)).toEqual([
      LESSON13_OFFLINE_EMBEDDING_MODEL,
    ]);
    await expect(
      pools.adminPool.query(
        "UPDATE products SET embedding_model = 'text-embedding-3-small' WHERE id = $1",
        ["product-alpha-jacket"],
      ),
    ).rejects.toMatchObject({ code: "23514" });

    const client = await pools.adminPool.connect();
    try {
      await client.query("BEGIN");
      await expect(
        client.query("UPDATE products SET embedding_model = NULL WHERE id = $1", [
          "product-alpha-jacket",
        ]),
      ).rejects.toMatchObject({ code: "23514" });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("перезаписує embeddings лише коли вони відсутні або належать іншому простору", async () => {
    const calls: string[] = [];
    const provider: EmbeddingProvider = {
      model: embeddings.model,
      embed: async (input) => {
        calls.push(input);
        return embeddings.embed(input);
      },
    };
    const store = new PostgresCatalogEmbeddingStore(pools.adminPool);

    await expect(seedCatalogEmbeddings(store, provider)).resolves.toBe(0);
    expect(calls).toHaveLength(0);

    await pools.adminPool.query(
      "UPDATE products SET embedding = NULL, embedding_model = NULL WHERE id = $1",
      ["product-alpha-jacket"],
    );
    await expect(seedCatalogEmbeddings(store, provider)).resolves.toBe(1);
    expect(calls).toEqual(["Зимова куртка\nТепла водостійка куртка для холодної погоди"]);

    await expect(seedCatalogEmbeddings(store, provider)).resolves.toBe(0);
    expect(calls).toHaveLength(1);

    const query = await embeddings.embed("теплий зимовий одяг");
    const offlineResults = await repository.searchProducts(
      "tenant-alpha",
      query,
      { query: "теплий зимовий одяг", inStockOnly: true, limit: 5 },
      embeddings.model,
    );
    expect(offlineResults.map((product) => product.id)).toEqual([
      "product-alpha-jacket",
      "product-alpha-raincoat",
      "product-alpha-clean-code",
    ]);

    const preservedVector = await pools.adminPool.query<{ embedding: string }>(
      "SELECT embedding::text AS embedding FROM products WHERE id = $1",
      ["product-alpha-jacket"],
    );
    await pools.adminPool.query(
      "UPDATE products SET embedding_model = 'lesson-13-legacy-embedding-unknown' WHERE id = $1",
      ["product-alpha-jacket"],
    );
    const legacyVector = await pools.adminPool.query<{
      embedding: string;
      embedding_model: string;
    }>("SELECT embedding::text AS embedding, embedding_model FROM products WHERE id = $1", [
      "product-alpha-jacket",
    ]);
    const legacySearch = await repository.searchProducts(
      "tenant-alpha",
      query,
      { query: "теплий зимовий одяг", inStockOnly: true, limit: 5 },
      embeddings.model,
    );
    expect(legacyVector.rows[0]?.embedding).toBe(preservedVector.rows[0]?.embedding);
    expect(legacyVector.rows[0]?.embedding_model).toBe("lesson-13-legacy-embedding-unknown");
    expect(legacySearch.map((product) => product.id)).not.toContain("product-alpha-jacket");
    await expect(seedCatalogEmbeddings(store, embeddings)).resolves.toBe(1);

    const liveStubCalls: string[] = [];
    const liveStub: EmbeddingProvider = {
      model: LESSON13_EMBEDDING_MODEL,
      embed: async (input) => {
        liveStubCalls.push(input);
        return embeddings.embed(input);
      },
    };
    await expect(seedCatalogEmbeddings(store, liveStub)).resolves.toBe(5);
    expect(liveStubCalls).toHaveLength(5);
    const liveResults = await repository.searchProducts(
      "tenant-alpha",
      query,
      { query: "теплий зимовий одяг", inStockOnly: true, limit: 5 },
      liveStub.model,
    );
    const staleOfflineResults = await repository.searchProducts(
      "tenant-alpha",
      query,
      { query: "теплий зимовий одяг", inStockOnly: true, limit: 5 },
      embeddings.model,
    );
    expect(liveResults.map((product) => product.id)).toEqual(offlineResults.map((p) => p.id));
    expect(staleOfflineResults).toEqual([]);

    await expect(seedCatalogEmbeddings(store, embeddings)).resolves.toBe(5);
    const restoredOfflineResults = await repository.searchProducts(
      "tenant-alpha",
      query,
      { query: "теплий зимовий одяг", inStockOnly: true, limit: 5 },
      embeddings.model,
    );
    const staleLiveResults = await repository.searchProducts(
      "tenant-alpha",
      query,
      { query: "теплий зимовий одяг", inStockOnly: true, limit: 5 },
      liveStub.model,
    );
    expect(restoredOfflineResults.map((product) => product.id)).toEqual(
      offlineResults.map((product) => product.id),
    );
    expect(staleLiveResults).toEqual([]);
  });

  it("виконує структурований параметризований пошук і не допускає SQL injection", async () => {
    const normal = await repository.getProductsByCategory("tenant-alpha", {
      category: "Одяг",
      limit: 10,
    });
    const injection = await repository.getProductsByCategory("tenant-alpha", {
      category: "Одяг' OR tenant_id = 'tenant-beta' --",
      limit: 10,
    });
    const bounded = await repository.getProductsByCategory("tenant-alpha", {
      category: "Одяг",
      limit: 1,
    });
    const table = await pools.adminPool.query<{ relation: string | null }>(
      "SELECT to_regclass('public.products')::text AS relation",
    );

    expect(normal.map((product) => product.id)).toEqual([
      "product-alpha-jacket",
      "product-alpha-raincoat",
    ]);
    expect(normal.some((product) => product.id === "product-beta-private")).toBe(false);
    expect(injection).toEqual([]);
    expect(bounded).toHaveLength(1);
    expect(table.rows[0]?.relation).toBe("products");
  });

  it("сортує реальні pgvector-результати за cosine distance ASC", async () => {
    const queryEmbedding = await embeddings.embed("теплий зимовий одяг");
    const results = await repository.searchProducts(
      "tenant-alpha",
      queryEmbedding,
      {
        query: "теплий зимовий одяг",
        inStockOnly: true,
        limit: 4,
      },
      embeddings.model,
    );

    expect(results.map((product) => product.id)).toEqual([
      "product-alpha-jacket",
      "product-alpha-raincoat",
      "product-alpha-clean-code",
    ]);
    expect(results[0]?.distance).toBeCloseTo(0, 8);
    expect(results[0]?.similarity).toBeCloseTo(1, 8);
    expect(results[1]?.distance).toBeGreaterThan(results[0]?.distance ?? -1);
    expect(results[2]?.distance).toBeGreaterThanOrEqual(results[1]?.distance ?? -1);
  });

  it("поєднує metadata-фільтри з vector search і повертає порожній результат", async () => {
    const queryEmbedding = await embeddings.embed("одяг для холодної погоди");
    const filtered = await repository.searchProducts(
      "tenant-alpha",
      queryEmbedding,
      {
        query: "одяг для холодної погоди",
        category: "Одяг",
        maxPriceCents: 50_000,
        inStockOnly: true,
        limit: 5,
      },
      embeddings.model,
    );
    const empty = await repository.searchProducts(
      "tenant-alpha",
      queryEmbedding,
      {
        query: "одяг для холодної погоди",
        category: "Неіснуюча категорія",
        inStockOnly: true,
        limit: 5,
      },
      embeddings.model,
    );

    expect(filtered.map((product) => product.id)).toEqual(["product-alpha-raincoat"]);
    expect(empty).toEqual([]);
  });

  it("ізолює semantic search за tenant", async () => {
    const queryEmbedding = await embeddings.embed("теплий зимовий одяг");
    const beta = await repository.searchProducts(
      "tenant-beta",
      queryEmbedding,
      {
        query: "теплий зимовий одяг",
        inStockOnly: true,
        limit: 5,
      },
      embeddings.model,
    );

    expect(beta.map((product) => product.id)).toEqual(["product-beta-private"]);
  });

  it("обчислює tenant-scoped inventory summary", async () => {
    const summary = await repository.getInventorySummary("tenant-alpha", {});
    const betaSummary = await repository.getInventorySummary("tenant-beta", {});

    expect(summary).toEqual({
      productCount: 4,
      totalStock: 27,
      averagePriceCents: 146_000,
    });
    expect(betaSummary).toEqual({
      productCount: 1,
      totalStock: 999,
      averagePriceCents: 100,
    });
  });

  it("оновлює лише stock поточного tenant у транзакції", async () => {
    const updated = await repository.updateProductStock("tenant-alpha", {
      productId: "product-alpha-jacket",
      stock: 17,
      reason: "Планова інвентаризація",
    });
    const crossTenant = await repository.updateProductStock("tenant-alpha", {
      productId: "product-beta-private",
      stock: 0,
      reason: "Спроба змінити чужий запис",
    });
    const beta = await pools.adminPool.query<{ stock: number }>(
      "SELECT stock FROM products WHERE id = $1",
      ["product-beta-private"],
    );

    expect(updated).toEqual({
      productId: "product-alpha-jacket",
      previousStock: 8,
      stock: 17,
    });
    expect(crossTenant).toBeNull();
    expect(beta.rows[0]?.stock).toBe(999);
  });

  it("виконує реальний DB write через agent лише після human approval", async () => {
    const agent = new SecuredCatalogAgent({
      model: new FakeToolCallingModel({
        toolCalls: [
          [
            {
              name: "update_product_stock",
              args: {
                productId: "product-alpha-jacket",
                stock: 23,
                reason: "Планова інвентаризація",
              },
              id: "integration-write",
            },
          ],
          [],
        ],
      }),
      repository,
      embeddingProvider: embeddings,
      auditLog: new InMemorySecurityAuditLog(),
    });
    const runOptions = {
      threadId: "integration-agent-write",
      authContext: {
        actorUserId: "user-operator",
        tenantId: "tenant-alpha",
        permissions: ["catalog:write"],
      },
    } as const;

    const pending = await agent.start("Встанови залишок куртки 23.", runOptions);
    const beforeApproval = await pools.adminPool.query<{ stock: number }>(
      "SELECT stock FROM products WHERE id = $1",
      ["product-alpha-jacket"],
    );
    const completed = await agent.resume(true, runOptions);
    const afterApproval = await pools.adminPool.query<{ stock: number }>(
      "SELECT stock FROM products WHERE id = $1",
      ["product-alpha-jacket"],
    );

    expect(pending.status).toBe("approval_required");
    expect(beforeApproval.rows[0]?.stock).toBe(8);
    expect(completed).toMatchObject({
      status: "completed",
      outcome: "completed",
      sideEffectCommitted: true,
    });
    expect(afterApproval.rows[0]?.stock).toBe(23);
  });

  it("забороняє reader write та writer зміну недозволеної колонки", async () => {
    await expect(
      pools.readPool.query("UPDATE products SET stock = 0 WHERE id = $1", ["product-alpha-jacket"]),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^(25006|42501)$/u) });
    await expect(
      pools.writePool.query("UPDATE products SET name = $1 WHERE id = $2", [
        "Небезпечна зміна",
        "product-alpha-jacket",
      ]),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("скасовує довгий read-запит через statement_timeout", async () => {
    const startedAt = Date.now();

    await expect(pools.readPool.query("SELECT pg_sleep(5)")).rejects.toMatchObject({
      code: "57014",
    });
    expect(Date.now() - startedAt).toBeLessThan(4_500);
  });
});
