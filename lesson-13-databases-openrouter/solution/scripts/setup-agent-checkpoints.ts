import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import {
  createOpenRouterAgentPool,
  createOpenRouterPostgresSaver,
  LESSON13_OPENROUTER_CHECKPOINT_SCHEMAS,
  verifyOpenRouterAgentRuntimeAccess,
} from "../src/agent-runtime.js";
import { readLesson13DatabaseEnv } from "../src/catalog-database-env.js";

export async function setupOpenRouterAgentCheckpoints(
  requiredSchemas: readonly (typeof LESSON13_OPENROUTER_CHECKPOINT_SCHEMAS)[number][] = LESSON13_OPENROUTER_CHECKPOINT_SCHEMAS,
): Promise<void> {
  const env = readLesson13DatabaseEnv();
  const runtimeUrl = new URL(env.LESSON13_OPENROUTER_AGENT_DATABASE_URL);
  if (decodeURIComponent(runtimeUrl.username) !== "catalog_agent_runtime") {
    throw new Error(
      "LESSON13_OPENROUTER_AGENT_DATABASE_URL має використовувати catalog_agent_runtime.",
    );
  }

  const adminPool = new Pool({
    connectionString: env.LESSON13_OPENROUTER_ADMIN_DATABASE_URL,
    max: 2,
  });
  const runtimePool = createOpenRouterAgentPool(env.LESSON13_OPENROUTER_AGENT_DATABASE_URL);

  try {
    for (const schema of requiredSchemas) {
      await createOpenRouterPostgresSaver(adminPool, schema).setup();
    }

    const migration = await readFile(
      new URL("../db/migrations/002_agent_runtime.sql", import.meta.url),
      "utf8",
    );
    await adminPool.query(migration);

    const password = decodeURIComponent(runtimeUrl.password);
    if (password !== "") {
      const passwordCommand = await adminPool.query<{ command: string }>(
        "SELECT format('ALTER ROLE %I PASSWORD %L', $1::text, $2::text) AS command",
        ["catalog_agent_runtime", password],
      );
      const command = passwordCommand.rows[0]?.command;
      if (command === undefined) {
        throw new Error("Не вдалося підготувати пароль catalog_agent_runtime.");
      }
      await adminPool.query(command);
    }

    const database = await adminPool.query<{ current_database: string }>(
      "SELECT current_database()",
    );
    const databaseName = database.rows[0]?.current_database;
    if (databaseName === undefined) {
      throw new Error("PostgreSQL не повернув назву бази даних.");
    }
    const connectGrant = await adminPool.query<{ command: string }>(
      "SELECT format('GRANT CONNECT ON DATABASE %I TO %I', $1::text, $2::text) AS command",
      [databaseName, "catalog_agent_runtime"],
    );
    const grantCommand = connectGrant.rows[0]?.command;
    if (grantCommand === undefined) {
      throw new Error("Не вдалося підготувати GRANT CONNECT для catalog_agent_runtime.");
    }
    await adminPool.query(grantCommand);

    await verifyOpenRouterAgentRuntimeAccess(runtimePool, requiredSchemas);
  } finally {
    await Promise.all([adminPool.end(), runtimePool.end()]);
  }
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  await setupOpenRouterAgentCheckpoints();
  console.info("Lesson 13 OpenRouter checkpoint schemas and runtime grants are ready.");
}
