import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import type { DocumentAi } from "../src/services/document-ai.js";
import { createApp } from "../src/app.js";
import type { AgentLoopResult, AgentLoopService } from "../src/services/agent-loop.js";

const documentAi: DocumentAi = {
  extract: async () => {
    throw new Error("Не використовується в цьому тесті.");
  },
  async *streamSummary() {
    return;
  },
};

const completedResult: AgentLoopResult = {
  status: "completed",
  text: "Grounded answer [C1].",
  stopReason: "task_completed",
  metrics: {
    modelCallCount: 2,
    toolCallCount: 1,
    toolExecutionAttemptCount: 1,
    tokenUsage: {
      inputTokens: 20,
      outputTokens: 8,
      totalTokens: 28,
    },
    durationMs: 12,
  },
  artifacts: [],
  trace: [],
};

async function startServer(
  agentLoop?: AgentLoopService,
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = createApp({
    ai: documentAi,
    ...(agentLoop === undefined ? {} : { agentLoop }),
  });
  const server: Server = app.listen(0);
  await once(server, "listening");
  const address = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
    },
  };
}

async function postJson(baseUrl: string, body: unknown): Promise<Response> {
  return fetch(`${baseUrl}/api/agent/loop`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Lesson 07 app", () => {
  it("зберігає попередні routes і додає POST /api/agent/loop", async () => {
    const run = vi.fn(async () => completedResult);
    const server = await startServer({ run });

    try {
      const healthResponse = await fetch(`${server.baseUrl}/health`);
      const loopResponse = await postJson(server.baseUrl, {
        message: "Коли проходять заняття?",
      });

      expect(healthResponse.status).toBe(200);
      expect(loopResponse.status).toBe(200);
      await expect(loopResponse.json()).resolves.toMatchObject({
        stopReason: "task_completed",
        metrics: {
          modelCallCount: 2,
          toolCallCount: 1,
        },
      });
      expect(run).toHaveBeenCalledOnce();
    } finally {
      await server.close();
    }
  });

  it("відхиляє невалідний request до запуску циклу", async () => {
    const run = vi.fn(async () => completedResult);
    const server = await startServer({ run });

    try {
      const response = await postJson(server.baseUrl, { message: "" });

      expect(response.status).toBe(400);
      expect(run).not.toHaveBeenCalled();
    } finally {
      await server.close();
    }
  });

  it("повертає 503, якщо Agent Loop runtime не налаштовано", async () => {
    const server = await startServer();

    try {
      const response = await postJson(server.baseUrl, {
        message: "Коли проходять заняття?",
      });

      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "SERVICE_UNAVAILABLE" },
      });
    } finally {
      await server.close();
    }
  });
});
