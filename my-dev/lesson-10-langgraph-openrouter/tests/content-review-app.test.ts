import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import type { DocumentAi } from "../src/services/document-ai.js";
import type { ReportWorkflowResult } from "../src/services/report-workflow.js";
import { createRecordedReport } from "../src/testing/scripted-10-report-model.js";
import { createApp } from "../src/app.js";
import {
  ContentReviewService,
  type ContentReviewWorkflow,
} from "../src/services/content-review-graph.js";
import { ScriptedDraftGenerator } from "../src/testing/scripted-draft-generator.js";

const documentAi: DocumentAi = {
  extract: async () => {
    throw new Error("Не використовується в цьому тесті.");
  },
  async *streamSummary() {
    return;
  },
};

const topic = "Нова колекція одягу";

async function startServer(options: {
  contentReview: ContentReviewWorkflow;
  runReportWorkflow?: (message: string) => Promise<ReportWorkflowResult>;
}): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = createApp({
    ai: documentAi,
    contentReview: options.contentReview,
    ...(options.runReportWorkflow === undefined
      ? {}
      : {
          reportWorkflow: {
            run: options.runReportWorkflow,
          },
        }),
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

async function postJson(baseUrl: string, path: string, body: unknown): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Lesson 10 OpenRouter app", () => {
  it("зберігає Report Workflow і додає LangGraph start/resume routes", async () => {
    const generator = new ScriptedDraftGenerator([
      "Нова колекція вже доступна.",
      "Нова колекція зі знижкою 15% уже доступна.",
    ]);
    const runReportWorkflow = vi.fn(async () => createRecordedReport("Попередній workflow"));
    const server = await startServer({
      contentReview: new ContentReviewService({ generator }),
      runReportWorkflow,
    });

    try {
      const previousResponse = await postJson(server.baseUrl, "/api/workflow/report", {
        message: "Попередній workflow",
      });
      const startResponse = await postJson(server.baseUrl, "/api/workflows/content-review", {
        topic,
        maxAttempts: 2,
        threadId: "http-review",
      });
      const decisionResponse = await postJson(
        server.baseUrl,
        "/api/workflows/content-review/http-review/decision",
        { shouldRetry: true },
      );

      expect(previousResponse.status).toBe(200);
      expect(startResponse.status).toBe(202);
      expect(decisionResponse.status).toBe(200);
      await expect(decisionResponse.json()).resolves.toMatchObject({
        status: "completed",
        state: {
          outcome: "approved",
          attempts: 2,
        },
      });
      expect(runReportWorkflow).toHaveBeenCalledOnce();
      expect(generator.calls).toHaveLength(2);
    } finally {
      await server.close();
    }
  });

  it("валідує start input до запуску графа", async () => {
    const start = vi.fn<ContentReviewService["start"]>();
    const service = {
      start,
      resume: vi.fn<ContentReviewService["resume"]>(),
    };
    const app = createApp({ ai: documentAi, contentReview: service });
    const server: Server = app.listen(0);
    await once(server, "listening");
    const address = server.address() as AddressInfo;

    try {
      const response = await postJson(
        `http://127.0.0.1:${address.port}`,
        "/api/workflows/content-review",
        { topic: "", maxAttempts: 0 },
      );

      expect(response.status).toBe(400);
      expect(start).not.toHaveBeenCalled();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("скасовує виконання графа після розриву HTTP-з'єднання", async () => {
    let receivedSignal: AbortSignal | undefined;
    let markStarted: () => void = () => undefined;
    let markAborted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const aborted = new Promise<void>((resolve) => {
      markAborted = resolve;
    });
    const start: ContentReviewWorkflow["start"] = async (_input, options) => {
      receivedSignal = options.signal;
      markStarted();

      return new Promise<never>((_resolve, reject) => {
        const signal = options.signal;

        if (signal === undefined) {
          reject(new Error("HTTP route не передав AbortSignal."));
          return;
        }

        const rejectOnAbort = (): void => {
          markAborted();
          const error = new Error("HTTP-запит скасовано.");
          error.name = "AbortError";
          reject(error);
        };

        if (signal.aborted) {
          rejectOnAbort();
          return;
        }

        signal.addEventListener("abort", rejectOnAbort, { once: true });
      });
    };
    const contentReview: ContentReviewWorkflow = {
      start,
      resume: async () => {
        throw new Error("Не використовується в цьому тесті.");
      },
    };
    const server = await startServer({ contentReview });
    const controller = new AbortController();

    try {
      const pendingResponse = fetch(`${server.baseUrl}/api/workflows/content-review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ topic, maxAttempts: 2, threadId: "http-abort" }),
        signal: controller.signal,
      });

      await started;
      controller.abort();

      await expect(pendingResponse).rejects.toMatchObject({ name: "AbortError" });
      await aborted;
      expect(receivedSignal?.aborted).toBe(true);
    } finally {
      await server.close();
    }
  });

  it("повертає 404 для невідомого thread_id", async () => {
    const server = await startServer({
      contentReview: new ContentReviewService({
        generator: new ScriptedDraftGenerator(["Не використовується."]),
      }),
    });

    try {
      const response = await postJson(
        server.baseUrl,
        "/api/workflows/content-review/missing/decision",
        { shouldRetry: false },
      );

      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "THREAD_NOT_FOUND" },
      });
    } finally {
      await server.close();
    }
  });
});
