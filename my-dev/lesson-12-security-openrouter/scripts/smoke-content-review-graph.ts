import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DocumentAi } from "../src/services/document-ai.js";
import { createApp } from "../src/app.js";
import {
  ContentReviewService,
  type ContentReviewRun,
} from "../src/services/content-review-graph.js";
import { ScriptedDraftGenerator } from "../src/testing/scripted-draft-generator.js";

const documentAi: DocumentAi = {
  extract: async () => {
    throw new Error("Document AI не використовується в local smoke.");
  },
  async *streamSummary() {
    return;
  },
};

const topic = "Нова колекція одягу";
const generator = new ScriptedDraftGenerator([
  "Нова колекція вже доступна.",
  "Нова колекція зі знижкою 15% уже доступна.",
]);
const contentReview = new ContentReviewService({ generator });

const app = createApp({
  ai: documentAi,
  contentReview,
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

  const invalidInputResponse = await fetch(`${baseUrl}/api/workflows/content-review`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ topic: "", maxAttempts: 0 }),
  });
  if (invalidInputResponse.status !== 400) {
    throw new Error(`Invalid input очікував 400, отримано ${invalidInputResponse.status}.`);
  }

  const startResponse = await fetch(`${baseUrl}/api/workflows/content-review`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      topic,
      maxAttempts: 2,
      threadId: "smoke-langgraph-thread",
    }),
  });
  if (startResponse.status !== 202) {
    throw new Error(`Start workflow очікував 202, отримано ${startResponse.status}.`);
  }
  const pending = (await startResponse.json()) as ContentReviewRun;

  if (pending.status !== "approval_required") {
    throw new Error("Smoke scenario не отримав approval interruption.");
  }

  const decisionResponse = await fetch(
    `${baseUrl}/api/workflows/content-review/smoke-langgraph-thread/decision`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ shouldRetry: true }),
    },
  );
  if (decisionResponse.status !== 200) {
    throw new Error(`Decision route очікував 200, отримано ${decisionResponse.status}.`);
  }
  const completed = (await decisionResponse.json()) as ContentReviewRun;

  if (completed.status !== "completed" || completed.state.outcome !== "approved") {
    throw new Error("Smoke scenario не завершився схваленням.");
  }

  console.log("PASS health=200");
  console.log("PASS invalid-input=400");
  console.log("PASS start (202 approval_required) -> decision resume (200 completed/approved)");
  console.log(`PASS attempts=${completed.state.attempts}`);
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}
