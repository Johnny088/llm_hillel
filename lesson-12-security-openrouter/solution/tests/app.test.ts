import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { DocumentAi } from "../src/services/document-ai.js";
import { createApp } from "../src/app.js";
import type { RagService } from "../src/services/rag-assistant.js";
import { REFUSAL_MESSAGE } from "../src/services/rag-assistant.js";

const documentAi: DocumentAi = {
  extract: vi.fn(),
  async *streamSummary() {
    return;
  },
};

async function startServer(
  ragAssistant?: RagService,
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = createApp({
    ai: documentAi,
    ...(ragAssistant === undefined ? {} : { ragAssistant }),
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
  return fetch(`${baseUrl}/api/agent/rag`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Lesson 06 OpenRouter app", () => {
  it("зберігає health endpoint попередніх занять і валідує RAG request", async () => {
    const ragAssistant: RagService = {
      answer: vi.fn(),
    };
    const server = await startServer(ragAssistant);

    try {
      const healthResponse = await fetch(`${server.baseUrl}/health`);
      const invalidResponse = await postJson(server.baseUrl, {
        mode: "session",
        question: "Відсутній sessionId.",
      });

      expect(healthResponse.status).toBe(200);
      expect(invalidResponse.status).toBe(400);
      expect(ragAssistant.answer).not.toHaveBeenCalled();
    } finally {
      await server.close();
    }
  });

  it("повертає code-level refusal як валідний результат", async () => {
    const ragAssistant: RagService = {
      answer: vi.fn().mockResolvedValue({
        status: "refused",
        reason: "no_relevant_context",
        mode: "session",
        sessionId: "student-1",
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
    const server = await startServer(ragAssistant);

    try {
      const response = await postJson(server.baseUrl, {
        mode: "session",
        sessionId: " student-1 ",
        question: "  Яка температура на Марсі? ",
      });

      expect(response.status).toBe(200);
      expect(ragAssistant.answer).toHaveBeenCalledWith({
        mode: "session",
        sessionId: "student-1",
        question: "Яка температура на Марсі?",
      });
      await expect(response.json()).resolves.toMatchObject({
        status: "refused",
        metrics: { modelCallCount: 0 },
      });
    } finally {
      await server.close();
    }
  });

  it("повертає 503 без RAG runtime і маскує внутрішню помилку", async () => {
    const unavailableServer = await startServer();

    try {
      const response = await postJson(unavailableServer.baseUrl, {
        mode: "conversation",
        question: "Коли заняття?",
      });
      expect(response.status).toBe(503);
    } finally {
      await unavailableServer.close();
    }

    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failingServer = await startServer({
      answer: vi.fn().mockRejectedValue(new Error("secret-index-details")),
    });

    try {
      const response = await postJson(failingServer.baseUrl, {
        mode: "conversation",
        question: "Коли заняття?",
      });
      const body = JSON.stringify(await response.json());

      expect(response.status).toBe(502);
      expect(body).toContain("RAG_ERROR");
      expect(body).not.toContain("secret-index-details");
      expect(errorLog).toHaveBeenCalledWith("[RAG Error]", {
        errorName: "Error",
      });
    } finally {
      await failingServer.close();
    }
  });
});
