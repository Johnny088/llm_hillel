import { once } from "node:events";
import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { loadEnvironment } from "../src/config/env.js";
import type { Lesson05OpenRouterRuntime } from "../src/runtime.js";
import { startLesson06Server } from "../src/server.js";
import type { ConversationService } from "../src/services/conversation-manager.js";
import type { DocumentAi } from "../src/services/document-ai.js";

function createConversationService(): ConversationService {
  return {
    send: vi.fn().mockResolvedValue({
      status: "success",
      mode: "session",
      sessionId: "rag-server-test",
      //   text: "Домашнє завдання здається протягом семи днів [C1].",
      text: "Домашнє завдання здається протягом семи календарних днів як Pull Request у навчальному репозиторії. [C1]",
      model: "configured-model",
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15,
        cachedTokens: 0,
        cacheWriteTokens: 0,
      },
      metrics: {
        modelCallCount: 1,
        toolCallCount: 0,
        totalLatencyMs: 1,
      },
      retainedTurns: 1,
    }),
    resetSession: vi.fn().mockReturnValue(false),
  };
}

describe("Lesson 06 RAG server wiring", () => {
  it("uses the local RAG assistant and bypasses the model when retrieval refuses", async () => {
    const reservation = createServer();
    reservation.listen(0);
    await once(reservation, "listening");
    const port = (reservation.address() as { port: number }).port;
    await new Promise<void>((resolve) => reservation.close(() => resolve()));

    const conversationManager = createConversationService();
    const close = vi.fn().mockResolvedValue(undefined);
    const documentAi: DocumentAi = {
      extract: vi.fn(),
      async *streamSummary() {
        return;
      },
    };
    const runtime = {
      openai: {} as Lesson05OpenRouterRuntime["openai"],
      dependencies: {
        ai: documentAi,
        conversationManager:
          conversationManager as Lesson05OpenRouterRuntime["conversationManager"],
      },
      conversationManager: conversationManager as Lesson05OpenRouterRuntime["conversationManager"],
      close,
    } satisfies Lesson05OpenRouterRuntime;
    const handle = await startLesson06Server(
      loadEnvironment({ OPENROUTER_API_KEY: "test-only-key", PORT: String(port) }),
      async () => runtime,
    );

    try {
      const groundedResponse = await fetch(`http://127.0.0.1:${port}/api/agent/rag`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "session",
          sessionId: "rag-server-test",
          question: "Який дедлайн домашнього завдання?",
        }),
      });
      await expect(groundedResponse.json()).resolves.toMatchObject({
        status: "success",
        citations: [{ label: "C1", chunkId: "course-handbook-homework" }],
        metrics: { embeddingCallCount: 1, modelCallCount: 1 },
      });
      expect(conversationManager.send).toHaveBeenCalledTimes(1);

      const refusalResponse = await fetch(`http://127.0.0.1:${port}/api/agent/rag`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "session",
          sessionId: "rag-server-test",
          question: "Яка температура на Марсі?",
        }),
      });
      await expect(refusalResponse.json()).resolves.toMatchObject({
        status: "refused",
        reason: "no_relevant_context",
        metrics: { modelCallCount: 0 },
      });
      expect(conversationManager.send).toHaveBeenCalledTimes(1);
    } finally {
      await handle.close();
    }

    expect(close).toHaveBeenCalledTimes(1);
  });
});
