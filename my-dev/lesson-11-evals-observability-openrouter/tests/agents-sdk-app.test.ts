import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import type { DocumentAi } from "../src/services/document-ai.js";
import type {
  ReportWorkflowResult,
  ReportWorkflowService,
} from "../src/services/report-workflow.js";
import { createApp } from "../src/app.js";
import {
  AgentsSdkReportService,
  InMemoryPublishedReportStore,
  type ReportAgentGraph,
  PendingApprovalNotFoundError,
  type ReportAgentService,
  type ReportAgentTurn,
} from "../src/services/agents-sdk-report.js";
import {
  createRecordedReport,
  ScriptedReportModel,
} from "../src/testing/scripted-10-report-model.js";

const documentAi: DocumentAi = {
  extract: async () => {
    throw new Error("Не використовується в цьому тесті.");
  },
  async *streamSummary() {
    return;
  },
};

const topic = "OpenAI Agents SDK";
const report = createRecordedReport(topic);
const pendingTurn: ReportAgentTurn = {
  status: "approval_required",
  runId: "run-123",
  sessionId: "session-1",
  approvals: [{ toolName: "publish_report" }],
  lastAgent: "report_specialist",
  metrics: {
    modelCallCount: 3,
    inputTokens: 30,
    outputTokens: 15,
    totalTokens: 45,
    durationMs: 10,
  },
};
const completedTurn: ReportAgentTurn = {
  status: "completed",
  sessionId: "session-1",
  finalOutput: "Звіт опубліковано.",
  lastAgent: "report_specialist",
  published: true,
  reportId: "report-123",
  report,
  metrics: {
    modelCallCount: 4,
    inputTokens: 40,
    outputTokens: 20,
    totalTokens: 60,
    durationMs: 15,
  },
};

async function startServer(options: {
  reportAgent?: ReportAgentService;
  reportWorkflow?: ReportWorkflowService;
}): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = createApp({
    ai: documentAi,
    ...(options.reportAgent === undefined ? {} : { reportAgent: options.reportAgent }),
    ...(options.reportWorkflow === undefined ? {} : { reportWorkflow: options.reportWorkflow }),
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

describe("Lesson 09 app", () => {
  it("повторює HTTP-рішення з тим самим runId після безпечного збою до публікації", async () => {
    const publisher = new InMemoryPublishedReportStore();
    const save = vi.spyOn(publisher, "save");
    const model = new ScriptedReportModel(topic);
    const service = new AgentsSdkReportService({
      reportWorkflow: { run: async () => report },
      publisher,
      model,
      maxOutputTokens: 200,
    });
    const server = await startServer({ reportAgent: service });

    try {
      const started = await postJson(server.baseUrl, "/api/agents/report", {
        message: "Створити звіт",
        sessionId: "http-retry-before-write",
      });
      const pending = (await started.json()) as { runId: string };
      const runner = (service as unknown as { graph: ReportAgentGraph }).graph.runner;
      vi.spyOn(runner, "run").mockRejectedValueOnce(new Error("збій runner до tool"));

      const failed = await postJson(
        server.baseUrl,
        `/api/agents/report/${pending.runId}/decision`,
        { approved: true },
      );
      const retried = await postJson(
        server.baseUrl,
        `/api/agents/report/${pending.runId}/decision`,
        { approved: true },
      );

      expect(started.status).toBe(202);
      expect(failed.status).toBe(502);
      await expect(failed.json()).resolves.toMatchObject({ error: { code: "AGENTS_SDK_ERROR" } });
      expect(retried.status).toBe(200);
      await expect(retried.json()).resolves.toMatchObject({ status: "completed" });
      expect(save).toHaveBeenCalledOnce();
    } finally {
      await server.close();
    }
  });

  it("повертає HTTP 409 для неоднозначного save і не повторює його", async () => {
    let saveCalls = 0;
    const model = new ScriptedReportModel(topic);
    const service = new AgentsSdkReportService({
      reportWorkflow: { run: async () => report },
      publisher: {
        save: async () => {
          saveCalls += 1;
          throw new Error("результат запису невідомий");
        },
        get: async () => undefined,
      },
      model,
      maxOutputTokens: 200,
    });
    const server = await startServer({ reportAgent: service });

    try {
      const started = await postJson(server.baseUrl, "/api/agents/report", {
        message: "Створити звіт",
        sessionId: "http-indeterminate-write",
      });
      const pending = (await started.json()) as { runId: string };
      const first = await postJson(server.baseUrl, `/api/agents/report/${pending.runId}/decision`, {
        approved: true,
      });
      const retry = await postJson(server.baseUrl, `/api/agents/report/${pending.runId}/decision`, {
        approved: true,
      });

      expect(started.status).toBe(202);
      expect(first.status).toBe(409);
      await expect(first.json()).resolves.toMatchObject({
        error: { code: "APPROVAL_INDETERMINATE" },
      });
      expect(retry.status).toBe(409);
      await expect(retry.json()).resolves.toMatchObject({
        error: { code: "APPROVAL_INDETERMINATE" },
      });
      expect(saveCalls).toBe(1);
    } finally {
      await server.close();
    }
  });

  it("зберігає route Заняття 8 і додає HTTP approval flow", async () => {
    const runReportWorkflow = vi.fn(async (): Promise<ReportWorkflowResult> => report);
    const start = vi.fn(async () => pendingTurn);
    const decide = vi.fn(async () => completedTurn);
    const server = await startServer({
      reportWorkflow: { run: runReportWorkflow },
      reportAgent: { start, decide },
    });

    try {
      const previousRoute = await postJson(server.baseUrl, "/api/workflow/report", {
        message: topic,
      });
      const startResponse = await postJson(server.baseUrl, "/api/agents/report", {
        message: `Створити звіт про ${topic}`,
        sessionId: "session-1",
      });
      const decisionResponse = await postJson(
        server.baseUrl,
        "/api/agents/report/run-123/decision",
        { approved: true },
      );

      expect(previousRoute.status).toBe(200);
      expect(startResponse.status).toBe(202);
      expect(decisionResponse.status).toBe(200);
      expect(runReportWorkflow).toHaveBeenCalledOnce();
      expect(start).toHaveBeenCalledOnce();
      expect(decide).toHaveBeenCalledWith("run-123", true);
    } finally {
      await server.close();
    }
  });

  it("валідує sessionId до запуску агента", async () => {
    const start = vi.fn(async () => pendingTurn);
    const server = await startServer({
      reportAgent: { start, decide: async () => completedTurn },
    });

    try {
      const response = await postJson(server.baseUrl, "/api/agents/report", {
        message: "Створити звіт",
        sessionId: "invalid session id",
      });

      expect(response.status).toBe(400);
      expect(start).not.toHaveBeenCalled();
    } finally {
      await server.close();
    }
  });

  it("повертає 404 для невідомого approval runId", async () => {
    const reportAgent: ReportAgentService = {
      start: async () => pendingTurn,
      decide: async () => {
        throw new PendingApprovalNotFoundError();
      },
    };
    const server = await startServer({ reportAgent });

    try {
      const response = await postJson(server.baseUrl, "/api/agents/report/missing/decision", {
        approved: true,
      });

      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "APPROVAL_NOT_FOUND" },
      });
    } finally {
      await server.close();
    }
  });

  it("повертає 409 для limit_reached без небезпечного повторного запуску", async () => {
    let workflowCalls = 0;
    const workflow: ReportWorkflowService = {
      run: async (): Promise<ReportWorkflowResult> => {
        workflowCalls += 1;
        return { ...report, status: "limit_reached" };
      },
    };
    const publisher = new InMemoryPublishedReportStore();
    const save = vi.spyOn(publisher, "save");
    const model = new ScriptedReportModel(topic);
    const reportAgent = new AgentsSdkReportService({
      reportWorkflow: workflow,
      publisher,
      model,
      maxOutputTokens: 200,
    });
    const server = await startServer({ reportAgent });

    try {
      const response = await postJson(server.baseUrl, "/api/agents/report", {
        message: "Створити звіт",
        sessionId: "session-limit",
      });

      expect(response.status).toBe(409);
      await expect(response.json()).resolves.toEqual({
        error: {
          code: "REPORT_REVIEW_LIMIT_REACHED",
          message: "Reviewer не схвалив звіт у встановленій кількості спроб.",
        },
      });
      expect(workflowCalls).toBe(1);
      expect(model.calls).toHaveLength(2);
      expect(save).not.toHaveBeenCalled();
    } finally {
      await server.close();
    }
  });
});
