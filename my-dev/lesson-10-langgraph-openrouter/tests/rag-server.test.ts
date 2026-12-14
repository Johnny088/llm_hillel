import { once } from "node:events";
import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { loadEnvironment } from "../src/config/env.js";
import type { Lesson05OpenRouterRuntime } from "../src/runtime.js";
import { startLesson06Server } from "../src/server.js";
import {
  ConversationManager,
  type ConversationChatClient,
  type ConversationModelTurn,
  type ConversationService,
} from "../src/services/conversation-manager.js";
import type { DocumentAi } from "../src/services/document-ai.js";

function createConversationService(): ConversationService {
  return {
    send: vi.fn().mockResolvedValue({
      status: "success",
      mode: "session",
      sessionId: "rag-server-test",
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

  it("returns masked 502 for a wrong-time answer through the real ConversationManager", async () => {
    const reservation = createServer();
    reservation.listen(0);
    await once(reservation, "listening");
    const port = (reservation.address() as { port: number }).port;
    await new Promise<void>((resolve) => reservation.close(() => resolve()));

    const validText =
      "Синхронні заняття проходять щовівторка та щочетверга о 18:30. Запис публікується наступного дня. [C1]";
    const wrongTimeText = validText.replace("18:30", "21:00");
    const createTurn = (outputText: string): ConversationModelTurn => ({
      outputText,
      assistantMessage: { content: outputText },
      model: "configured-model",
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15,
        cachedTokens: 0,
        cacheWriteTokens: 0,
      },
      modelCallCount: 1,
      toolCallCount: 0,
    });
    const chatClient: ConversationChatClient = {
      createTurn: vi
        .fn()
        .mockResolvedValueOnce(createTurn(validText))
        .mockResolvedValueOnce(createTurn(wrongTimeText)),
    };
    const conversationManager = new ConversationManager(chatClient);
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
      const successResponse = await fetch(`http://127.0.0.1:${port}/api/agent/rag`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "session",
          sessionId: "rag-http-grounding",
          question: "Коли проходять заняття?",
        }),
      });
      await expect(successResponse.json()).resolves.toMatchObject({
        status: "success",
        text: validText,
      });
      expect(successResponse.status).toBe(200);

      const invalidResponse = await fetch(`http://127.0.0.1:${port}/api/agent/rag`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "session",
          sessionId: "rag-http-grounding",
          question: "Коли проходять заняття?",
        }),
      });
      const body = JSON.stringify(await invalidResponse.json());
      expect(invalidResponse.status).toBe(502);
      expect(body).toContain("RAG_ERROR");
      expect(body).not.toContain("21:00");
      expect(chatClient.createTurn).toHaveBeenCalledTimes(2);
    } finally {
      await handle.close();
    }

    expect(close).toHaveBeenCalledTimes(1);
  });
});
