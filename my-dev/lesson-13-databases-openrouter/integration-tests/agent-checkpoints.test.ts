import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { emptyCheckpoint } from "@langchain/langgraph";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readLesson13DatabaseEnv } from "../src/catalog-database-env.js";
import { PostgresCatalogApprovalStore } from "../src/approval-store.js";
import { resetDeterministicCatalog } from "../src/testing/catalog-database-fixture.js";
import {
  createOpenRouterAgentPool,
  createOpenRouterPostgresSaver,
  createOpenRouterThreadLockPool,
  LESSON13_OPENROUTER_CHECKPOINT_SCHEMAS,
  OPENROUTER_AGENT_CHECKPOINT_SCHEMAS,
  verifyOpenRouterAgentRuntimeAccess,
} from "../src/agent-runtime.js";
import { ActiveCatalogAgentThreadError, PostgresThreadLock } from "../src/thread-lock.js";

describe.sequential("Lesson 13 OpenRouter checkpoint PostgreSQL acceptance", () => {
  const env = readLesson13DatabaseEnv(process.env);
  let adminPool: Pool;
  let runtimePool: Pool;
  let firstLockPool: Pool;
  let secondLockPool: Pool;

  beforeAll(async () => {
    adminPool = new Pool({
      connectionString: env.LESSON13_OPENROUTER_ADMIN_DATABASE_URL,
      max: 2,
    });
    runtimePool = createOpenRouterAgentPool(env.LESSON13_OPENROUTER_AGENT_DATABASE_URL);
    firstLockPool = createOpenRouterThreadLockPool(env.LESSON13_OPENROUTER_AGENT_DATABASE_URL);
    secondLockPool = createOpenRouterThreadLockPool(env.LESSON13_OPENROUTER_AGENT_DATABASE_URL);
    await verifyOpenRouterAgentRuntimeAccess(runtimePool, LESSON13_OPENROUTER_CHECKPOINT_SCHEMAS);
  });

  afterAll(async () => {
    await Promise.all(
      [adminPool, runtimePool, firstLockPool, secondLockPool]
        .filter((pool): pool is Pool => pool !== undefined)
        .map((pool) => pool.end()),
    );
  });

  it("rejects an administrator connection as the application runtime role", async () => {
    await expect(
      verifyOpenRouterAgentRuntimeAccess(adminPool, LESSON13_OPENROUTER_CHECKPOINT_SCHEMAS),
    ).rejects.toThrow("run the explicit OpenRouter agent checkpoint setup migration");
  });

  it("keeps the same graph thread id isolated across checkpoint schemas", async () => {
    const threadId = `or-schema-isolation-${randomUUID()}`;
    const catalogSaver = createOpenRouterPostgresSaver(
      runtimePool,
      OPENROUTER_AGENT_CHECKPOINT_SCHEMAS.catalog,
    );
    const reviewSaver = createOpenRouterPostgresSaver(
      runtimePool,
      OPENROUTER_AGENT_CHECKPOINT_SCHEMAS.contentReview,
    );
    try {
      const catalogConfig = await catalogSaver.put(
        { configurable: { thread_id: threadId } },
        {
          ...emptyCheckpoint(),
          channel_values: { marker: "catalog" },
          channel_versions: { marker: 1 },
        },
        { source: "input", step: -1, parents: {} },
        { marker: 1 },
      );
      const reviewConfig = await reviewSaver.put(
        { configurable: { thread_id: threadId } },
        {
          ...emptyCheckpoint(),
          channel_values: { marker: "content-review" },
          channel_versions: { marker: 1 },
        },
        { source: "input", step: -1, parents: {} },
        { marker: 1 },
      );

      await expect(
        catalogSaver.getTuple({ configurable: { thread_id: threadId } }),
      ).resolves.toMatchObject({ checkpoint: { channel_values: { marker: "catalog" } } });
      await expect(
        reviewSaver.getTuple({ configurable: { thread_id: threadId } }),
      ).resolves.toMatchObject({ checkpoint: { channel_values: { marker: "content-review" } } });
      expect(catalogConfig.configurable?.checkpoint_id).not.toBe(
        reviewConfig.configurable?.checkpoint_id,
      );
    } finally {
      await Promise.all([catalogSaver.deleteThread(threadId), reviewSaver.deleteThread(threadId)]);
    }
  });

  it("serializes one graph thread across independent lock pools", async () => {
    const threadId = `or-thread-lock-${randomUUID()}`;
    const firstInstance = new PostgresThreadLock(firstLockPool, "lesson13-openrouter-catalog");
    const secondInstance = new PostgresThreadLock(secondLockPool, "lesson13-openrouter-catalog");
    const releaseFirst = await firstInstance.acquire(threadId);
    try {
      await expect(secondInstance.acquire(threadId)).rejects.toBeInstanceOf(
        ActiveCatalogAgentThreadError,
      );
    } finally {
      await releaseFirst();
    }

    const releaseSecond = await secondInstance.acquire(threadId);
    await releaseSecond();
  });

  it("restores a pending catalog approval after process exit with fresh PostgreSQL pools", async () => {
    const threadId = `or-process-approval-${randomUUID()}`;
    const agentDomain = "lesson13-openrouter-catalog-process-approval";
    const approvalStore = new PostgresCatalogApprovalStore(runtimePool, agentDomain);
    const checkpointer = createOpenRouterPostgresSaver(
      runtimePool,
      OPENROUTER_AGENT_CHECKPOINT_SCHEMAS.catalog,
    );

    try {
      await resetDeterministicCatalog(adminPool);

      const prepared = parseRestartWorkerReport(
        await runApprovalRestartWorker("prepare", threadId, agentDomain),
      );
      expect(prepared).toMatchObject({
        phase: "prepare",
        threadId,
        status: "approval_required",
        sideEffectCommitted: false,
      });
      expect(prepared.pid).not.toBe(process.pid);
      expect(prepared.runtimeBackendPid).toBeGreaterThan(0);
      await expect(approvalStore.get(threadId)).resolves.toMatchObject({
        authContext: {
          actorUserId: "user-operator",
          tenantId: "tenant-alpha",
          permissions: ["catalog:read", "catalog:write"],
        },
        action: {
          productId: "product-alpha-jacket",
          stock: 23,
          reason: "Process restart approval test",
        },
        decisionState: "pending",
      });
      await expect(
        checkpointer.getTuple({ configurable: { thread_id: threadId } }),
      ).resolves.toBeDefined();
      const beforeResume = await adminPool.query<{ stock: number }>(
        "SELECT stock FROM products WHERE id = $1",
        ["product-alpha-jacket"],
      );
      expect(beforeResume.rows[0]?.stock).toBe(8);

      const resumed = parseRestartWorkerReport(
        await runApprovalRestartWorker("resume", threadId, agentDomain),
      );
      expect(resumed).toMatchObject({
        phase: "resume",
        threadId,
        status: "completed",
        sideEffectCommitted: true,
      });
      expect(resumed.pid).not.toBe(prepared.pid);
      expect(resumed.runtimeBackendPid).toBeGreaterThan(0);
      expect(resumed.runtimeBackendPid).not.toBe(prepared.runtimeBackendPid);
      const afterResume = await adminPool.query<{ stock: number }>(
        "SELECT stock FROM products WHERE id = $1",
        ["product-alpha-jacket"],
      );
      expect(afterResume.rows[0]?.stock).toBe(23);
      await expect(approvalStore.get(threadId)).resolves.toBeUndefined();
      await expect(
        checkpointer.getTuple({ configurable: { thread_id: threadId } }),
      ).resolves.toBeUndefined();
    } finally {
      try {
        await Promise.all([approvalStore.delete(threadId), checkpointer.deleteThread(threadId)]);
      } finally {
        await resetDeterministicCatalog(adminPool);
      }
    }
  }, 120_000);
});

type RestartWorkerPhase = "prepare" | "resume";

interface RestartWorkerReport {
  phase: RestartWorkerPhase;
  threadId: string;
  pid: number;
  runtimeBackendPid: number;
  status: "approval_required" | "completed";
  sideEffectCommitted: boolean;
}

const restartWorkerReportPrefix = "CATALOG_APPROVAL_RESTART:";

function parseRestartWorkerReport(stdout: string): RestartWorkerReport {
  const line = stdout
    .split(/\r?\n/u)
    .find((candidate) => candidate.startsWith(restartWorkerReportPrefix));
  if (line === undefined) {
    throw new Error(`Approval restart worker did not emit a report. Output: ${stdout}`);
  }
  return JSON.parse(line.slice(restartWorkerReportPrefix.length)) as RestartWorkerReport;
}

function runApprovalRestartWorker(
  phase: RestartWorkerPhase,
  threadId: string,
  agentDomain: string,
): Promise<string> {
  const testDirectory = fileURLToPath(new URL("../", import.meta.url));
  const testFilePath = fileURLToPath(import.meta.url);
  const workerPath = fileURLToPath(
    new URL("./catalog-approval-restart-worker.ts", import.meta.url),
  );
  const bootstrap = `
    if (process.platform === "win32" && typeof process.geteuid !== "function") {
      Object.defineProperty(process, "geteuid", { configurable: true, value: () => 0 });
    }
    const { createRequire } = await import("node:module");
    const { pathToFileURL } = await import("node:url");
    const [testFile, worker, ...args] = process.argv.slice(1);
    if (testFile === undefined || worker === undefined) throw new Error("Missing worker paths.");
    const requireFromTestFile = createRequire(testFile);
    const { register } = requireFromTestFile("tsx/esm/api");
    register();
    process.argv = [process.execPath, worker, ...args];
    await import(pathToFileURL(worker).href);
  `;
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        bootstrap,
        testFilePath,
        workerPath,
        phase,
        threadId,
        agentDomain,
      ],
      {
        cwd: testDirectory,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(`Approval restart worker timed out during ${phase}.`));
    }, 55_000);
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("close", (code, signal) => {
      clearTimeout(timeout);
      if (code === 0) {
        resolve(stdout);
      } else {
        reject(
          new Error(`Approval restart worker ${phase} exited with ${signal ?? code}: ${stderr}`),
        );
      }
    });
  });
}
