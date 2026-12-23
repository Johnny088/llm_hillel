import { describe, expect, it } from "vitest";
import { InMemorySecurityAuditLog } from "../src/security.js";
import { createCatalogTools } from "../src/catalog-tools.js";
import type { CatalogRepository } from "../src/catalog-repository.js";
import { DeterministicEmbeddingProvider } from "../src/testing/deterministic-embeddings.js";

describe("catalog tools", () => {
  it("exposes only the allowlisted tools with strict database inputs", () => {
    const repository = {} as CatalogRepository;
    const tools = createCatalogTools({
      repository,
      embeddingProvider: new DeterministicEmbeddingProvider(),
      auditLog: new InMemorySecurityAuditLog(),
    });

    expect(tools.all.map((entry) => entry.name)).toEqual([
      "get_products_by_category",
      "search_products_semantically",
      "get_inventory_summary",
      "update_product_stock",
    ]);
    expect(
      tools.getProductsByCategory.schema.safeParse({
        category: "Одяг",
        limit: 5,
        sql: "DROP TABLE products",
      }).success,
    ).toBe(false);
  });
});
