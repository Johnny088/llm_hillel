import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { Pool } from "pg";

export const OPENROUTER_AGENT_CHECKPOINT_SCHEMAS = {
  catalog: "lesson13_openrouter_catalog_checkpoints",
  contentReview: "lesson13_openrouter_content_review_checkpoints",
  security: "lesson13_openrouter_security_checkpoints",
} as const;

export const LESSON13_OPENROUTER_CHECKPOINT_SCHEMAS = [
  OPENROUTER_AGENT_CHECKPOINT_SCHEMAS.catalog,
  OPENROUTER_AGENT_CHECKPOINT_SCHEMAS.contentReview,
  OPENROUTER_AGENT_CHECKPOINT_SCHEMAS.security,
] as const;

export type OpenRouterCheckpointSchema =
  (typeof OPENROUTER_AGENT_CHECKPOINT_SCHEMAS)[keyof typeof OPENROUTER_AGENT_CHECKPOINT_SCHEMAS];

export function createOpenRouterAgentPool(connectionString: string): Pool {
  return new Pool({ connectionString, max: 5 });
}

/**
 * Lock sessions are separate from checkpoint queries. A held advisory lock
 * must never consume every connection in the saver pool and starve its writes.
 */
export function createOpenRouterThreadLockPool(connectionString: string): Pool {
  return new Pool({ connectionString, max: 8 });
}

export function createOpenRouterPostgresSaver(
  pool: Pool,
  schema: OpenRouterCheckpointSchema,
): PostgresSaver {
  return new PostgresSaver(pool, undefined, { schema });
}

export async function openOpenRouterRuntimeSaver(
  connectionString: string,
  schema: OpenRouterCheckpointSchema,
  requiredSchemas: readonly string[],
): Promise<{ pool: Pool; checkpointer: PostgresSaver }> {
  const pool = createOpenRouterAgentPool(connectionString);
  try {
    await verifyOpenRouterAgentRuntimeAccess(pool, requiredSchemas);
    return { pool, checkpointer: createOpenRouterPostgresSaver(pool, schema) };
  } catch (error: unknown) {
    await pool.end().catch(() => undefined);
    throw error;
  }
}

export function asBaseCheckpointSaver(saver: PostgresSaver): BaseCheckpointSaver {
  return saver;
}

export async function verifyOpenRouterAgentRuntimeAccess(
  pool: Pool,
  schemas: readonly string[],
): Promise<void> {
  const result = await pool.query<{
    schema_name: string;
    table_name: string;
    relation_exists: boolean;
    has_schema_usage: boolean;
    can_select: boolean;
    can_insert: boolean;
    can_update: boolean;
    can_delete: boolean;
    can_create_schema_objects: boolean;
    is_privileged_role: boolean;
    is_runtime_role: boolean;
  }>(
    `WITH required(schema_name, table_name, needs_write) AS (
       SELECT schema_name, table_name, true
       FROM unnest($1::text[]) AS schema_name
       CROSS JOIN unnest(ARRAY['checkpoints', 'checkpoint_blobs', 'checkpoint_writes']) AS table_name
       UNION ALL
       SELECT schema_name, 'checkpoint_migrations', false
       FROM unnest($1::text[]) AS schema_name
       UNION ALL
       SELECT 'lesson13_openrouter_runtime', 'catalog_pending_approvals', true
     )
     SELECT required.schema_name,
            required.table_name,
            to_regclass(format('%I.%I', required.schema_name, required.table_name)) IS NOT NULL AS relation_exists,
            has_schema_privilege(current_user, required.schema_name, 'USAGE') AS has_schema_usage,
            has_table_privilege(current_user, format('%I.%I', required.schema_name, required.table_name), 'SELECT') AS can_select,
            CASE WHEN required.needs_write THEN
              has_table_privilege(current_user, format('%I.%I', required.schema_name, required.table_name), 'INSERT')
            ELSE true END AS can_insert,
            CASE WHEN required.needs_write THEN
              has_table_privilege(current_user, format('%I.%I', required.schema_name, required.table_name), 'UPDATE')
            ELSE true END AS can_update,
            CASE WHEN required.needs_write THEN
              has_table_privilege(current_user, format('%I.%I', required.schema_name, required.table_name), 'DELETE')
            ELSE true END AS can_delete,
            has_schema_privilege(current_user, required.schema_name, 'CREATE') AS can_create_schema_objects,
            EXISTS (
              SELECT 1 FROM pg_roles AS privileged_role
              WHERE pg_has_role(current_user, privileged_role.oid, 'MEMBER')
                AND (
                  privileged_role.rolsuper OR privileged_role.rolcreatedb OR
                  privileged_role.rolcreaterole OR privileged_role.rolbypassrls
                )
            ) AS is_privileged_role,
            EXISTS (
              SELECT 1 FROM pg_roles
              WHERE rolname = current_user AND rolcanlogin AND NOT rolinherit
            ) AND current_user = 'catalog_agent_runtime' AS is_runtime_role
     FROM required
     ORDER BY required.schema_name, required.table_name`,
    [schemas],
  );

  const invalid = result.rows.filter(
    (row) =>
      !row.relation_exists ||
      !row.has_schema_usage ||
      !row.can_select ||
      !row.can_insert ||
      !row.can_update ||
      !row.can_delete ||
      row.can_create_schema_objects ||
      row.is_privileged_role ||
      !row.is_runtime_role,
  );
  if (invalid.length > 0) {
    const missing = invalid.map((row) => `${row.schema_name}.${row.table_name}`).join(", ");
    throw new Error(
      `PostgreSQL checkpoints/runtime grants are incomplete for ${missing}; run the explicit OpenRouter agent checkpoint setup migration as an administrator.`,
    );
  }
}
