import { readFile } from "node:fs/promises";
import { closeCatalogPools, createCatalogPools } from "../src/catalog-database.js";
import { loadLesson13DatabaseEnv } from "../src/catalog-database-env.js";
import { setupOpenRouterAgentCheckpoints } from "./setup-agent-checkpoints.js";

const env = loadLesson13DatabaseEnv();
const pools = createCatalogPools({
  adminUrl: env.LESSON13_OPENROUTER_ADMIN_DATABASE_URL,
  readUrl: env.LESSON13_OPENROUTER_READ_DATABASE_URL,
  writeUrl: env.LESSON13_OPENROUTER_WRITE_DATABASE_URL,
});

try {
  const migrationSql = await readFile(
    new URL("../db/migrations/001_catalog.sql", import.meta.url),
    "utf8",
  );
  await pools.adminPool.query(migrationSql);
  await setupOpenRouterAgentCheckpoints();
  console.info("Міграцію Lesson 13 OpenRouter застосовано.");
} finally {
  await closeCatalogPools(pools);
}
