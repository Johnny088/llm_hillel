import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DocumentAi } from "../src/services/document-ai.js";
import { createApp } from "../src/app.js";
import { AgentsSdkReportService, type ReportAgentTurn } from "../src/services/agents-sdk-report.js";
import {
  RecordedReportWorkflow,
  ScriptedReportModel,
} from "../src/testing/scripted-10-report-model.js";

const documentAi: DocumentAi = {
  extract: async () => {
    throw new Error("Document AI не використовується в local smoke.");
  },
  async *streamSummary() {
    return;
  },
};

const topic = "OpenAI Agents SDK у навчальних проєктах";
const model = new ScriptedReportModel(topic);
const reportWorkflow = new RecordedReportWorkflow(topic);
const reportAgent = new AgentsSdkReportService({
  reportWorkflow,
  model,
  maxOutputTokens: 200,
});

const app = createApp({
  ai: documentAi,
  reportWorkflow,
  reportAgent,
});

const server: Server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const port = (server.address() as AddressInfo).port;
const baseUrl = `http://127.0.0.1:${port}`;

try {
  const healthResponse = await fetch(`${baseUrl}/health`);
  if (healthResponse.status !== 200) {
    throw new Error(`Health route повернув статус ${healthResponse.status}.`);
  }

  const workflowResponse = await fetch(`${baseUrl}/api/workflow/report`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: topic }),
  });
  if (workflowResponse.status !== 200) {
    throw new Error(`Prior workflow route повернув статус ${workflowResponse.status}.`);
  }

  const invalidInputResponse = await fetch(`${baseUrl}/api/agents/report`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: topic, sessionId: "invalid session id" }),
  });
  if (invalidInputResponse.status !== 400) {
    throw new Error(`Invalid input очікував 400, отримано ${invalidInputResponse.status}.`);
  }

  const unknownRunResponse = await fetch(`${baseUrl}/api/agents/report/missing-run-id/decision`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ approved: true }),
  });
  if (unknownRunResponse.status !== 404) {
    throw new Error(`Unknown run decision очікував 404, отримано ${unknownRunResponse.status}.`);
  }

  const startResponse = await fetch(`${baseUrl}/api/agents/report`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: `ЗВІТ: ${topic}`, sessionId: "smoke-session" }),
  });
  if (startResponse.status !== 202) {
    throw new Error(`Start report route очікував 202, отримано ${startResponse.status}.`);
  }
  const pending = (await startResponse.json()) as ReportAgentTurn;

  if (pending.status !== "approval_required") {
    throw new Error("Smoke scenario не отримав approval interruption.");
  }

  if (pending.approvals.some((approval) => approval.toolName !== "publish_report")) {
    throw new Error("Smoke scenario отримав неочікуваний approval tool.");
  }

  const decisionResponse = await fetch(`${baseUrl}/api/agents/report/${pending.runId}/decision`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ approved: true }),
  });
  if (decisionResponse.status !== 200) {
    throw new Error(`Decision route очікував 200, отримано ${decisionResponse.status}.`);
  }
  const completed = (await decisionResponse.json()) as ReportAgentTurn;

  if (completed.status !== "completed" || !completed.published) {
    throw new Error("Smoke scenario не опублікував звіт після approval.");
  }

  const followUpResponse = await fetch(`${baseUrl}/api/agents/report`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      message: "КОНТЕКСТ: назвати попередню тему",
      sessionId: "smoke-session",
    }),
  });
  if (followUpResponse.status !== 200) {
    throw new Error(`Follow-up turn очікував 200, отримано ${followUpResponse.status}.`);
  }
  const followUp = (await followUpResponse.json()) as ReportAgentTurn;

  if (
    followUp.status !== "completed" ||
    !followUp.finalOutput.includes(topic) ||
    !model.sessionHistoryObserved
  ) {
    throw new Error("Smoke scenario не підтвердив session context.");
  }

  const tracing = reportAgent.getTracingConfiguration();

  if (tracing.traceIncludeSensitiveData !== false) {
    throw new Error("Smoke scenario виявив небезпечну tracing configuration.");
  }

  console.log("PASS health=200, prior-workflow=200");
  console.log("PASS invalid-input=400, unknown-decision=404");
  console.log("PASS handoff -> tool -> approval (202) -> resume (200) -> session follow-up (200)");
  console.log(`PASS lastAgent=${completed.lastAgent}`);
  console.log("PASS traceIncludeSensitiveData=false");
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}
