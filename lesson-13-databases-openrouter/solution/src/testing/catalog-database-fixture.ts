import { readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { PostgresCatalogEmbeddingStore } from "../catalog-repository.js";
import { seedCatalogEmbeddings } from "../catalog-seed-embeddings.js";
import { DeterministicEmbeddingProvider } from "./deterministic-embeddings.js";

/**
 * Повертає каталог у відомий стан: TRUNCATE, seed, далі deterministic embeddings.
 * Ресурс SQL визначається відносно цього модуля, незалежно від cwd.
 */
export async function resetDeterministicCatalog(adminPool: Pool): Promise<void> {
  const seedSql = await readFile(new URL("../../db/seed.sql", import.meta.url), "utf8");
  await adminPool.query("TRUNCATE TABLE products");
  await adminPool.query(seedSql);
  await seedCatalogEmbeddings(
    new PostgresCatalogEmbeddingStore(adminPool),
    new DeterministicEmbeddingProvider(),
  );
}
