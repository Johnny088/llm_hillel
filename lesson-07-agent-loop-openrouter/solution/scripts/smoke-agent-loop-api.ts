import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DocumentAi } from "../src/services/document-ai.js";
import { REFUSAL_MESSAGE, type RagService } from "../src/services/rag-assistant.js";
import { createApp } from "../src/app.js";
import type { AgentLoopResult, AgentLoopService } from "../src/services/agent-loop.js";

const documentAi: DocumentAi = {
  extract: async () => {
    throw new Error("Document AI не використовується в local smoke.");
  },
  async *streamSummary() {
    return;
  },
};
const ragAssistant: RagService = {
  answer: async () => ({
    status: "refused",
    reason: "no_relevant_context",
    mode: "session",
    sessionId: "smoke",
    text: REFUSAL_MESSAGE,
    citations: [],
    retrieval: {
      threshold: 0.65,
      topK: 3,
      candidateCount: 6,
      matchedCount: 0,
    },
    metrics: {
      embeddingCallCount: 1,
      modelCallCount: 0,
      toolCallCount: 0,
    },
  }),
};
const completedResult: AgentLoopResult = {
  status: "completed",
  text: "Домашнє завдання здається протягом семи днів [C1].",
  stopReason: "task_completed",
  metrics: {
    modelCallCount: 2,
    toolCallCount: 1,
    toolExecutionAttemptCount: 1,
    tokenUsage: { inputTokens: 20, outputTokens: 8, totalTokens: 28 },
    durationMs: 12,
  },
  artifacts: [],
  trace: [],
};
const agentLoop: AgentLoopService = {
  run: async () => completedResult,
};
const app = createApp({ ai: documentAi, ragAssistant, agentLoop });
const server: Server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const port = (server.address() as AddressInfo).port;
const baseUrl = `http://127.0.0.1:${port}`;

try {
  const health = await fetch(`${baseUrl}/health`);
  const rag = await fetch(`${baseUrl}/api/agent/rag`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mode: "session",
      sessionId: "smoke",
      question: "Яка погода?",
    }),
  });
  const loop = await fetch(`${baseUrl}/api/agent/loop`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "Який дедлайн домашнього завдання?" }),
  });
  const loopBody = (await loop.json()) as AgentLoopResult;

  if (
    health.status !== 200 ||
    rag.status !== 200 ||
    loop.status !== 200 ||
    loopBody.stopReason !== "task_completed"
  ) {
    throw new Error(
      `Local smoke failed: health=${health.status}, rag=${rag.status}, loop=${loop.status}.`,
    );
  }

  console.log(
    `PASS Lesson 07 OpenRouter local smoke: health=${health.status}, ` +
      `rag=${rag.status}, loop=${loop.status}, stopReason=${loopBody.stopReason}`,
  );
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}
