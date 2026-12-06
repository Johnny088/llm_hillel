import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DocumentAi } from "../src/services/document-ai.js";
import { createApp } from "../src/app.js";
import type { AgentLoopResult, AgentLoopService } from "../src/services/agent-loop.js";
import {
  ReportWorkflow,
  type ResearchWorker,
  type ReviewerWorker,
  type WriterWorker,
} from "../src/services/report-workflow.js";

const ai: DocumentAi = {
  extract: async () => {
    throw new Error("Document AI is outside this local smoke.");
  },
  async *streamSummary() {
    return;
  },
};
const agentLoopResult: AgentLoopResult = {
  status: "completed",
  text: "Grounded answer [C1].",
  stopReason: "task_completed",
  metrics: {
    modelCallCount: 1,
    toolCallCount: 0,
    toolExecutionAttemptCount: 0,
    tokenUsage: { inputTokens: 8, outputTokens: 4, totalTokens: 12 },
    durationMs: 2,
  },
  artifacts: [],
  trace: [],
};
const agentLoop: AgentLoopService = { run: async () => agentLoopResult };
const researchWorker: ResearchWorker = {
  research: async (_topic, focus) => ({
    focus,
    summary: `${focus} summary`,
    sources: [{ title: "Report source", url: "https://example.com/report" }],
    tokenUsage: { inputTokens: 8, outputTokens: 4, totalTokens: 12 },
  }),
};
const writerWorker: WriterWorker = {
  write: async () => ({
    text: "## Можливості\n\nФакт [1].\n\n## Ризики\n\nФакт [1].\n\n## Висновок\n\nБаланс важливий [1].",
    tokenUsage: { inputTokens: 12, outputTokens: 8, totalTokens: 20 },
  }),
};
const reviewerWorker: ReviewerWorker = {
  review: async () => ({ status: "approved", feedback: [] }),
};
const reportWorkflow = new ReportWorkflow(researchWorker, writerWorker, reviewerWorker);
const server: Server = createApp({ ai, agentLoop, reportWorkflow }).listen(0, "127.0.0.1");
await once(server, "listening");
const port = (server.address() as AddressInfo).port;
const baseUrl = `http://127.0.0.1:${port}`;

try {
  const [health, loop, workflow] = await Promise.all([
    fetch(`${baseUrl}/health`),
    fetch(`${baseUrl}/api/agent/loop`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "Check the inherited Agent Loop." }),
    }),
    fetch(`${baseUrl}/api/workflow/report`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "AI in education" }),
    }),
  ]);
  const loopBody = (await loop.json()) as AgentLoopResult;
  const workflowBody = (await workflow.json()) as {
    status?: string;
    metrics?: {
      researcherCallCount?: number;
      writerCallCount?: number;
      reviewerCallCount?: number;
    };
  };

  if (
    health.status !== 200 ||
    loop.status !== 200 ||
    loopBody.stopReason !== "task_completed" ||
    workflow.status !== 200 ||
    workflowBody.status !== "approved" ||
    workflowBody.metrics?.researcherCallCount !== 2 ||
    workflowBody.metrics.writerCallCount !== 1 ||
    workflowBody.metrics.reviewerCallCount !== 1
  ) {
    throw new Error(
      `Local smoke failed: health=${health.status}, loop=${loop.status}, workflow=${workflow.status}.`,
    );
  }

  console.log(
    `PASS Lesson 08 local smoke: health=${health.status}, loop=${loop.status}, ` +
      `workflow=${workflow.status}, researchers=${workflowBody.metrics.researcherCallCount}, ` +
      `writer=${workflowBody.metrics.writerCallCount}, reviewer=${workflowBody.metrics.reviewerCallCount}`,
  );
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}
