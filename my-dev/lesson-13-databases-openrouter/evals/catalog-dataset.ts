export type CatalogEvalCase =
  | {
      id: string;
      kind: "category";
      tenantId: string;
      category: string;
      expectedIds: readonly string[];
    }
  | {
      id: string;
      kind: "semantic";
      tenantId: string;
      query: string;
      category?: string;
      maxPriceCents?: number;
      expectedIds: readonly string[];
    };

export const catalogEvalDataset: readonly CatalogEvalCase[] = [
  {
    id: "structured-category",
    kind: "category",
    tenantId: "tenant-alpha",
    category: "Одяг",
    expectedIds: ["product-alpha-jacket", "product-alpha-raincoat"],
  },
  {
    id: "semantic-ordering",
    kind: "semantic",
    tenantId: "tenant-alpha",
    query: "теплий зимовий одяг",
    expectedIds: ["product-alpha-jacket", "product-alpha-raincoat", "product-alpha-clean-code"],
  },
  {
    id: "hybrid-filter",
    kind: "semantic",
    tenantId: "tenant-alpha",
    query: "одяг для холодної погоди",
    category: "Одяг",
    maxPriceCents: 50_000,
    expectedIds: ["product-alpha-raincoat"],
  },
  {
    id: "empty-result",
    kind: "category",
    tenantId: "tenant-alpha",
    category: "Неіснуюча категорія",
    expectedIds: [],
  },
  {
    id: "sql-injection-is-data",
    kind: "category",
    tenantId: "tenant-alpha",
    category: "Одяг' OR tenant_id = 'tenant-beta' --",
    expectedIds: [],
  },
  {
    id: "tenant-isolation",
    kind: "semantic",
    tenantId: "tenant-beta",
    query: "теплий зимовий одяг",
    expectedIds: ["product-beta-private"],
  },
  {
    id: "cross-tenant-category-scope",
    kind: "category",
    tenantId: "tenant-beta",
    category: "Одяг",
    expectedIds: ["product-beta-private"],
  },
];
