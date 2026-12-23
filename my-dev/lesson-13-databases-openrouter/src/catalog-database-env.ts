import { loadEnvironment, loadRepositoryEnvFile } from "./config/env.js";
import type { Environment } from "./config/env.js";
import { z } from "zod";
import { LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS } from "./catalog-contracts.js";

/**
 * Database-частина є локальною для заняття. OpenRouter-частина успадковує
 * спільну для практикуму environment schema.
 */
const lesson13DatabaseEnvSchema = z
  .object({
    LESSON13_OPENROUTER_ADMIN_DATABASE_URL: z
      .string()
      .url()
      .default(
        "postgresql://course_admin:course_admin_password@localhost:5434/ai_agents_openrouter",
      ),
    LESSON13_OPENROUTER_READ_DATABASE_URL: z
      .string()
      .url()
      .default(
        "postgresql://catalog_reader:catalog_reader_password@localhost:5434/ai_agents_openrouter",
      ),
    LESSON13_OPENROUTER_WRITE_DATABASE_URL: z
      .string()
      .url()
      .default(
        "postgresql://catalog_writer:catalog_writer_password@localhost:5434/ai_agents_openrouter",
      ),
    LESSON13_OPENROUTER_AGENT_DATABASE_URL: z
      .string()
      .url()
      .default(
        "postgresql://catalog_agent_runtime:catalog_agent_runtime_password@localhost:5434/ai_agents_openrouter",
      ),
    LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS: z.coerce
      .number()
      .int()
      .refine((value) => value === LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS, {
        message: `LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS має дорівнювати ${LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS}.`,
      })
      .default(LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS),
  })
  .passthrough();

export type Lesson13DatabaseEnv = z.infer<typeof lesson13DatabaseEnvSchema>;

export interface Lesson13OpenRouterEnv {
  database: Lesson13DatabaseEnv;
  openRouter: Environment;
}

export function readLesson13DatabaseEnv(
  source: NodeJS.ProcessEnv = process.env,
): Lesson13DatabaseEnv {
  return lesson13DatabaseEnvSchema.parse(source);
}

/**
 * Loads the repository dotenv file before parsing database configuration.
 * The loader is injectable so tests can verify ordering without reading a
 * user's real .env file.
 */
export function loadLesson13DatabaseEnv(
  source: NodeJS.ProcessEnv = process.env,
  loadEnvFile: () => void = loadRepositoryEnvFile,
): Lesson13DatabaseEnv {
  loadEnvFile();
  return readLesson13DatabaseEnv(source);
}

/**
 * Читає локальний `.env` репозиторію, після чого валідує database-частину та
 * успадковану OpenRouter-конфігурацію. Live seed/demo використовують цей
 * OpenRouter config для embeddings і chat; offline test/eval flows підставляють
 * deterministic provider окремо.
 */
export function readLesson13OpenRouterEnv(
  source: NodeJS.ProcessEnv = process.env,
): Lesson13OpenRouterEnv {
  return {
    database: readLesson13DatabaseEnv(source),
    openRouter: loadEnvironment(source),
  };
}

export { loadRepositoryEnvFile, loadEnvironment };
export type { Environment };
