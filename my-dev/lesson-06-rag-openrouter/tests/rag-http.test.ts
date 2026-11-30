import { once } from "node:events";
import { type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { REFUSAL_MESSAGE, type RagRunResult } from "../src/services/rag-assistant.js";
import type { DocumentAi } from "../src/services/document-ai.js";

async function start(app: ReturnType<typeof createApp>) {
  const server: Server = app.listen(0);
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

const ai: DocumentAi = {
  extract: async () => {
    throw new Error("unused in RAG route tests");
  },
  async *streamSummary() {
    return;
  },
};

function refusal(): RagRunResult {
  return {
    status: "refused",
    reason: "no_relevant_context",
    mode: "session",
    sessionId: "http-test",
    text: REFUSAL_MESSAGE,
    citations: [],
    retrieval: { threshold: 0.65, topK: 3, candidateCount: 6, matchedCount: 0 },
    metrics: { embeddingCallCount: 1, modelCallCount: 0, toolCallCount: 0 },
  };
}

describe("RAG HTTP route", () => {
  it("validates input, calls the service and returns its refusal result", async () => {
    const answer = vi.fn(async () => refusal());
    const server = await start(createApp({ ai, ragAssistant: { answer } }));
    try {
      const invalid = await fetch(`${server.url}/api/agent/rag`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "session", sessionId: "http-test", question: "  " }),
      });
      expect(invalid.status).toBe(400);
      expect(answer).not.toHaveBeenCalled();

      const valid = await fetch(`${server.url}/api/agent/rag`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "session",
          sessionId: "http-test",
          question: "Питання про Марс",
        }),
      });
      expect(valid.status).toBe(200);
      await expect(valid.json()).resolves.toMatchObject({
        reason: "no_relevant_context",
        citations: [],
      });
      expect(answer).toHaveBeenCalledTimes(1);
    } finally {
      await server.close();
    }
  });

  it("повертає 503, коли runtime не налаштовано", async () => {
    const server = await start(createApp({ ai }));
    try {
      const response = await fetch(`${server.url}/api/agent/rag`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "session", sessionId: "http-test", question: "Питання" }),
      });
      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "SERVICE_UNAVAILABLE" },
      });
    } finally {
      await server.close();
    }
  });

  it("маскує внутрішню помилку RAG service як 502", async () => {
    const answer = vi.fn(async () => {
      throw new Error("private provider detail");
    });
    const server = await start(createApp({ ai, ragAssistant: { answer } }));
    try {
      const response = await fetch(`${server.url}/api/agent/rag`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "session", sessionId: "http-test", question: "Питання" }),
      });
      expect(response.status).toBe(502);
      const body = (await response.json()) as { error: { code: string; message: string } };
      expect(body.error).toMatchObject({ code: "RAG_ERROR" });
      expect(body.error.message).not.toContain("private provider detail");
    } finally {
      await server.close();
    }
  });
});
