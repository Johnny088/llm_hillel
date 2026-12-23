import { PostgresCatalogRepository } from "../src/catalog-repository.js";
import { closeCatalogPools, createCatalogPools } from "../src/catalog-database.js";
import { DeterministicEmbeddingProvider } from "../src/testing/deterministic-embeddings.js";
import { loadLesson13DatabaseEnv } from "../src/catalog-database-env.js";
import { resetDeterministicCatalog } from "../src/testing/catalog-database-fixture.js";
import { catalogEvalDataset, type CatalogEvalCase } from "./catalog-dataset.js";

// Eval працює повністю offline: deterministic test double і справжній
// pgvector-пошук, але жодного мережевого виклику та жодного API key.
const env = loadLesson13DatabaseEnv();
const pools = createCatalogPools({
  adminUrl: env.LESSON13_OPENROUTER_ADMIN_DATABASE_URL,
  readUrl: env.LESSON13_OPENROUTER_READ_DATABASE_URL,
  writeUrl: env.LESSON13_OPENROUTER_WRITE_DATABASE_URL,
});
const repository = new PostgresCatalogRepository(pools.readPool, pools.writePool);
const embeddings = new DeterministicEmbeddingProvider();
let failures = 0;

try {
  await resetDeterministicCatalog(pools.adminPool);

  for (const evalCase of catalogEvalDataset) {
    const actualIds = await runEvalCase(evalCase);
    const passed = JSON.stringify(actualIds) === JSON.stringify(evalCase.expectedIds);
    console.info(`${passed ? "PASS" : "FAIL"} ${evalCase.id}`);

    if (!passed) {
      failures += 1;
      console.info({ expectedIds: evalCase.expectedIds, actualIds });
    }
  }
} finally {
  await closeCatalogPools(pools);
}

if (failures > 0) {
  process.exitCode = 1;
} else {
  console.info(
    `Eval успішно завершено: ${catalogEvalDataset.length}/${catalogEvalDataset.length}.`,
  );
}

async function runEvalCase(evalCase: CatalogEvalCase): Promise<string[]> {
  if (evalCase.kind === "category") {
    const products = await repository.getProductsByCategory(evalCase.tenantId, {
      category: evalCase.category,
      limit: 10,
    });
    return products.map((product) => product.id);
  }

  const queryEmbedding = await embeddings.embed(evalCase.query);
  const products = await repository.searchProducts(
    evalCase.tenantId,
    queryEmbedding,
    {
      query: evalCase.query,
      ...(evalCase.category === undefined ? {} : { category: evalCase.category }),
      ...(evalCase.maxPriceCents === undefined ? {} : { maxPriceCents: evalCase.maxPriceCents }),
      inStockOnly: true,
      limit: 10,
    },
    embeddings.model,
  );
  return products.map((product) => product.id);
}
