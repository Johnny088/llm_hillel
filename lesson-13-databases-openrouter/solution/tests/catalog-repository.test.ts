import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import { PostgresCatalogRepository } from "../src/catalog-repository.js";

describe("PostgresCatalogRepository", () => {
  it("passes tenant, category, and limit as SQL parameters", async () => {
    const query = vi.fn(async () => ({ rows: [], rowCount: 0 }));
    const repository = new PostgresCatalogRepository({ query } as unknown as Pool, {} as Pool);
    const category = "Одяг' OR tenant_id = 'tenant-beta' --";

    await expect(
      repository.getProductsByCategory("tenant-alpha", { category, limit: 10 }),
    ).resolves.toEqual([]);

    const [sql, values] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("tenant_id = $1");
    expect(sql).toContain("category = $2");
    expect(sql).not.toContain(category);
    expect(values).toEqual(["tenant-alpha", category, 10]);
  });
});
