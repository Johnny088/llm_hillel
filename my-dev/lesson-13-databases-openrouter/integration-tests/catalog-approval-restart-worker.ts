import { FakeToolCallingModel } from "langchain";
import { Pool } from "pg";
import { readLesson13DatabaseEnv } from "../src/catalog-database-env.js";
import { SecuredCatalogAgent } from "../src/catalog-agent.js";
import { PostgresCatalogRepository } from "../src/catalog-repository.js";
import { DeterministicEmbeddingProvider } from "../src/testing/deterministic-embeddings.js";
import { InMemorySecurityAuditLog } from "../src/security.js";
import { PostgresCatalogApprovalStore } from "../src/approval-store.js";
import {
  createOpenRouterAgentPool,
  createOpenRouterPostgresSaver,
  createOpenRouterThreadLockPool,
  LESSON13_OPENROUTER_CHECKPOINT_SCHEMAS,
  OPENROUTER_AGENT_CHECKPOINT_SCHEMAS,
  verifyOpenRouterAgentRuntimeAccess,
} from "../src/agent-runtime.js";
import { PostgresThreadLock } from "../src/thread-lock.js";

type WorkerPhase = "prepare" | "resume";

const [phaseArg, threadId, agentDomain] = process.argv.slice(2);
if (
  (phaseArg !== "prepare" && phaseArg !== "resume") ||
  threadId === undefined ||
  agentDomain === undefined
) {
  throw new Error("Expected `prepare|resume <threadId> <agentDomain>` arguments.");
}
const phase: WorkerPhase = phaseArg;

const env = readLesson13DatabaseEnv();
const runtimePool = createOpenRouterAgentPool(env.LESSON13_OPENROUTER_AGENT_DATABASE_URL);
const lockPool = createOpenRouterThreadLockPool(env.LESSON13_OPENROUTER_AGENT_DATABASE_URL);
const readPool = new Pool({
  connectionString: env.LESSON13_OPENROUTER_READ_DATABASE_URL,
  max: 2,
});
const writePool = new Pool({
  connectionString: env.LESSON13_OPENROUTER_WRITE_DATABASE_URL,
  max: 2,
});

const authContext = {
  actorUserId: "user-operator",
  tenantId: "tenant-alpha",
  permissions: ["catalog:read", "catalog:write"] as const,
};
const runOptions = { threadId, authContext };
const approvalStore = new PostgresCatalogApprovalStore(runtimePool, agentDomain);
const checkpointer = createOpenRouterPostgresSaver(
  runtimePool,
  OPENROUTER_AGENT_CHECKPOINT_SCHEMAS.catalog,
);
let status: "approval_required" | "completed";
let sideEffectCommitted: boolean;

try {
  await verifyOpenRouterAgentRuntimeAccess(runtimePool, LESSON13_OPENROUTER_CHECKPOINT_SCHEMAS);
  const agent = new SecuredCatalogAgent({
    model: new FakeToolCallingModel({
      toolCalls:
        phase === "prepare"
          ? [
              [
                {
                  name: "update_product_stock",
                  args: {
                    productId: "product-alpha-jacket",
                    stock: 23,
                    reason: "Process restart approval test",
                  },
                  id: "process-restart-write",
                },
              ],
              [],
            ]
          : [[]],
    }),
    repository: new PostgresCatalogRepository(readPool, writePool),
    embeddingProvider: new DeterministicEmbeddingProvider(),
    auditLog: new InMemorySecurityAuditLog(),
    checkpointer,
    approvalStore,
    threadLock: new PostgresThreadLock(lockPool, agentDomain),
  });

  if (phase === "prepare") {
    const result = await agent.start("Set product-alpha-jacket stock to 23.", runOptions);
    if (result.status !== "approval_required" || result.sideEffectCommitted) {
      throw new Error(
        `Expected a pending approval without a committed side effect, received ${result.status}.`,
      );
    }
    const pending = await approvalStore.get(threadId);
    if (
      pending?.authContext.actorUserId !== authContext.actorUserId ||
      pending.authContext.tenantId !== authContext.tenantId ||
      pending.action.productId !== "product-alpha-jacket" ||
      pending.action.stock !== 23
    ) {
      throw new Error(
        "Expected the PostgreSQL approval store to contain the pending action owner.",
      );
    }
    status = result.status;
    sideEffectCommitted = result.sideEffectCommitted;
  } else {
    const pending = await agent.getPendingApproval(runOptions);
    if (pending?.productId !== "product-alpha-jacket" || pending.stock !== 23) {
      throw new Error("The fresh process could not restore the pending approval.");
    }
    const result = await agent.resume(true, runOptions);
    if (result.status !== "completed" || !result.sideEffectCommitted) {
      throw new Error(
        `Expected the approval resume to commit the stock update, received ${result.status}.`,
      );
    }
    status = result.status;
    sideEffectCommitted = result.sideEffectCommitted;
  }

  const backend = await runtimePool.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
  const runtimeBackendPid = backend.rows[0]?.pid;
  if (runtimeBackendPid === undefined) {
    throw new Error("The runtime pool did not return its PostgreSQL backend PID.");
  }

  await Promise.all([runtimePool.end(), lockPool.end(), readPool.end(), writePool.end()]);
  console.info(
    `CATALOG_APPROVAL_RESTART:${JSON.stringify({
      phase,
      threadId,
      pid: process.pid,
      runtimeBackendPid,
      status,
      sideEffectCommitted,
    })}`,
  );
} catch (error: unknown) {
  await Promise.allSettled([runtimePool.end(), lockPool.end(), readPool.end(), writePool.end()]);
  throw error;
}
