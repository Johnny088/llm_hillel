import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { DocumentAi } from "../src/services/document-ai.js";
import type { AgentLoopService } from "../src/services/agent-loop.js";
import type {
  ReportWorkflowResult,
  ReportWorkflowService,
} from "../src/services/report-workflow.js";

const ai: DocumentAi = {
  extract: async () => {
    throw new Error("Document AI is not used in this test.");
  },
  async *streamSummary() {
    return;
  },
};
const agentLoop: AgentLoopService = {
  run: async () => {
    throw new Error("Agent Loop is not used in this test.");
  },
};
const result: ReportWorkflowResult = {
  status: "approved",
  topic: "AI у навчанні",
  text: "Звіт [1](https://example.com/source).",
  sources: [{ title: "Source", url: "https://example.com/source" }],
  metrics: {
    researcherCallCount: 2,
    writerCallCount: 1,
    reviewerCallCount: 1,
    revisionCount: 0,
    modelCallCount: 4,
    tokenUsage: { inputTokens: 12, outputTokens: 8, totalTokens: 20 },
    sourceCount: 1,
    durationMs: 8,
  },
};

async function startServer(reportWorkflow?: ReportWorkflowService) {
  const server: Server = createApp({
    ai,
    agentLoop,
    ...(reportWorkflow === undefined ? {} : { reportWorkflow }),
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

describe("Lesson 08 Report Workflow route", () => {
  it("validates the request and returns the workflow result", async () => {
    const run = vi.fn<ReportWorkflowService["run"]>(async () => result);
    const server = await startServer({ run });

    try {
      const invalid = await fetch(`${server.baseUrl}/api/workflow/report`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: " " }),
      });
      expect(invalid.status).toBe(400);
      expect(run).not.toHaveBeenCalled();

      const response = await fetch(`${server.baseUrl}/api/workflow/report`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: " AI у навчанні " }),
      });
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({
        status: "approved",
        topic: "AI у навчанні",
        metrics: { researcherCallCount: 2, writerCallCount: 1, reviewerCallCount: 1 },
      });
      expect(run).toHaveBeenCalledOnce();
      expect(run.mock.calls[0]?.[0]).toBe("AI у навчанні");
      expect(run.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal);
    } finally {
      await server.close();
    }
  });

  it("returns a stable service error when the workflow runtime is absent", async () => {
    const server = await startServer();

    try {
      const response = await fetch(`${server.baseUrl}/api/workflow/report`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "Тема" }),
      });
      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "SERVICE_UNAVAILABLE" },
      });
    } finally {
      await server.close();
    }
  });

  it("does not expose provider error details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const server = await startServer({
      run: async () => Promise.reject(new Error("private detail")),
    });

    try {
      const response = await fetch(`${server.baseUrl}/api/workflow/report`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "Тема" }),
      });
      const body = (await response.json()) as { error?: { message?: string } };
      expect(response.status).toBe(502);
      expect(JSON.stringify(body)).not.toContain("private detail");
      expect(log).toHaveBeenCalledWith("[Report Workflow Error]", { errorName: "Error" });
    } finally {
      log.mockRestore();
      await server.close();
    }
  });
});
