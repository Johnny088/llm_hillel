import { readFile } from "node:fs/promises";
import { PostgresCatalogEmbeddingStore } from "../src/catalog-repository.js";
import { closeCatalogPools, createCatalogPools } from "../src/catalog-database.js";
import { OpenRouterEmbeddingProvider } from "../src/catalog-embeddings.js";
import { loadEnvironment, loadLesson13DatabaseEnv } from "../src/catalog-database-env.js";
import { seedCatalogEmbeddings } from "../src/catalog-seed-embeddings.js";
import { DeterministicEmbeddingProvider } from "../src/testing/deterministic-embeddings.js";

const env = loadLesson13DatabaseEnv();
const args = process.argv.slice(2);
const unsupportedArgs = args.filter((arg) => arg !== "--live");

if (unsupportedArgs.length > 0) {
  throw new Error(`Невідомі аргументи seed: ${unsupportedArgs.join(", ")}.`);
}

const live = args.includes("--live");
const embeddingProvider = live
  ? createLiveEmbeddingProvider()
  : new DeterministicEmbeddingProvider();
const pools = createCatalogPools({
  adminUrl: env.LESSON13_OPENROUTER_ADMIN_DATABASE_URL,
  readUrl: env.LESSON13_OPENROUTER_READ_DATABASE_URL,
  writeUrl: env.LESSON13_OPENROUTER_WRITE_DATABASE_URL,
});

try {
  const seedSql = await readFile(new URL("../db/seed.sql", import.meta.url), "utf8");
  await pools.adminPool.query(seedSql);
  const store = new PostgresCatalogEmbeddingStore(pools.adminPool);
  const count = await seedCatalogEmbeddings(store, embeddingProvider);
  console.info(`Embeddings збережено: ${count} (${live ? "live" : "offline"}).`);
} finally {
  await closeCatalogPools(pools);
}

function createLiveEmbeddingProvider(): OpenRouterEmbeddingProvider {
  const openRouter = loadEnvironment(process.env);
  return new OpenRouterEmbeddingProvider({
    apiKey: openRouter.OPENROUTER_API_KEY,
    baseURL: openRouter.OPENROUTER_BASE_URL,
    httpReferer: openRouter.OPENROUTER_HTTP_REFERER,
    appTitle: openRouter.OPENROUTER_APP_TITLE,
    timeoutMs: openRouter.OPENROUTER_TIMEOUT_MS,
    maxRetries: 0,
  });
}
