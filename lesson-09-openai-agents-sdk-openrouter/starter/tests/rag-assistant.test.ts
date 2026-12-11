import { describe, expect, it, vi } from "vitest";
import { preparedIndex, PreparedIndexQueryEmbedder } from "../data/prepared-index.js";
import type {
  ConversationChatClient,
  ConversationModelTurn,
  ConversationRunResult,
  ConversationService,
} from "../src/services/conversation-manager.js";
import { ConversationManager } from "../src/services/conversation-manager.js";
import type { ConversationHistoryStore } from "../src/memory/conversation-history.js";
import {
  CitationValidationError,
  GroundingValidationError,
  RagAssistant,
  REFUSAL_MESSAGE,
  Retriever,
} from "../src/services/rag-assistant.js";

function createConversationResult(text: string): ConversationRunResult {
  return {
    status: "success",
    mode: "session",
    sessionId: "student-1",
    text,
    model: "configured-model",
    usage: {
      inputTokens: 30,
      outputTokens: 12,
      totalTokens: 42,
      cachedTokens: 0,
      cacheWriteTokens: 0,
    },
    metrics: {
      modelCallCount: 1,
      toolCallCount: 0,
      totalLatencyMs: 25,
    },
    retainedTurns: 1,
  };
}

function createConversationService(text: string): ConversationService {
  return {
    send: vi.fn().mockResolvedValue(createConversationResult(text)),
    resetSession: vi.fn().mockReturnValue(false),
  };
}

describe("RagAssistant", () => {
  it("виконує code-level refusal без виклику Conversation Manager", async () => {
    const conversationManager = createConversationService("Не має викликатися.");
    const assistant = new RagAssistant(
      new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()),
      conversationManager,
    );

    const result = await assistant.answer({
      mode: "session",
      sessionId: "student-1",
      question: "Як приготувати карбонару?",
    });

    expect(result).toMatchObject({
      status: "refused",
      reason: "no_relevant_context",
      text: REFUSAL_MESSAGE,
      citations: [],
      metrics: {
        embeddingCallCount: 1,
        modelCallCount: 0,
      },
    });
    expect(conversationManager.send).not.toHaveBeenCalled();
  });

  it("продовжує Conversation Manager і повертає лише фактично використані citations", async () => {
    const conversationManager = createConversationService(
      "Домашнє завдання здається протягом семи календарних днів як Pull Request у навчальному репозиторії. [C2]",
    );
    const assistant = new RagAssistant(
      new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()),
      conversationManager,
    );

    const result = await assistant.answer({
      mode: "session",
      sessionId: "student-1",
      question: "Коли проходять заняття та який дедлайн домашнього завдання?",
    });

    expect(conversationManager.send).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "session",
        sessionId: "student-1",
        message: expect.stringContaining("RETRIEVED_CONTEXT_JSON"),
      }),
      {
        instructions: expect.stringContaining("повний текст одного власного retrieved chunk"),
        enableUserFactTool: false,
        includeUserFacts: false,
        validateOutput: expect.any(Function),
      },
    );
    expect(result).toMatchObject({
      status: "success",
      citations: [
        {
          label: "C2",
          source: "course-handbook.md",
          chunkId: "course-handbook-homework",
          score: 0.7071,
        },
      ],
      metrics: {
        embeddingCallCount: 1,
        modelCallCount: 1,
      },
    });
  });

  it("передає RAG turn у режимі conversation і повертає створений conversationId", async () => {
    const conversationManager: ConversationService = {
      send: vi.fn().mockResolvedValue({
        status: "success",
        mode: "conversation",
        conversationId: "conv_rag_1",
        text: "Домашнє завдання здається протягом семи календарних днів як Pull Request у навчальному репозиторії. [C1]",
        model: "configured-model",
        usage: {
          inputTokens: 30,
          outputTokens: 12,
          totalTokens: 42,
          cachedTokens: 0,
          cacheWriteTokens: 0,
        },
        metrics: {
          modelCallCount: 1,
          toolCallCount: 0,
          totalLatencyMs: 25,
        },
        retainedTurns: 1,
      }),
      resetSession: vi.fn().mockReturnValue(false),
    };
    const assistant = new RagAssistant(
      new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()),
      conversationManager,
    );

    const result = await assistant.answer({
      mode: "conversation",
      question: "Який дедлайн домашнього завдання?",
    });

    expect(conversationManager.send).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "conversation",
        message: expect.stringContaining("RETRIEVED_CONTEXT_JSON"),
      }),
      expect.objectContaining({
        enableUserFactTool: false,
        includeUserFacts: false,
      }),
    );
    expect(result).toMatchObject({
      status: "success",
      mode: "conversation",
      conversationId: "conv_rag_1",
      citations: [{ label: "C1", chunkId: "course-handbook-homework" }],
    });
  });

  it.each([
    "Домашнє завдання здається протягом семи днів.",
    "Домашнє завдання здається протягом семи днів [C9].",
    "Домашнє завдання здається протягом семи днів [C1] [D4].",
    "Домашнє завдання здається протягом семи днів [C1] [REF4].",
    "Домашнє завдання здається протягом семи днів [C1] [c1].",
  ])("відхиляє відповідь без citation label або з невідомою label: %s", async (text) => {
    const assistant = new RagAssistant(
      new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()),
      createConversationService(text),
    );
    const request = {
      mode: "session" as const,
      sessionId: "student-1",
      question: "Який дедлайн домашнього завдання?",
    };

    await expect(assistant.answer(request)).rejects.toBeInstanceOf(CitationValidationError);
  });

  it("ігнорує звичайний bracketed prose, якщо є дозволена citation", async () => {
    const assistant = new RagAssistant(
      new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()),
      createConversationService(
        "[Примітка] Домашнє завдання здається протягом семи календарних днів як Pull Request у навчальному репозиторії. [C1]",
      ),
    );

    const result = await assistant.answer({
      mode: "session",
      sessionId: "student-1",
      question: "Який дедлайн домашнього завдання?",
    });

    expect(result.status).toBe("success");
    expect(result.citations.map((citation) => citation.label)).toEqual(["C1"]);
  });

  it("приймає кілька повних чанків окремими блоками з власними labels", async () => {
    const assistant = new RagAssistant(
      new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()),
      createConversationService(
        "Синхронні заняття проходять щовівторка та щочетверга о 18:30. Запис публікується наступного дня. [C1]\n\nДомашнє завдання здається протягом семи календарних днів як Pull Request у навчальному репозиторії. [C2]",
      ),
    );

    const result = await assistant.answer({
      mode: "session",
      sessionId: "student-1",
      question: "Коли проходять заняття та який дедлайн домашнього завдання?",
    });

    expect(result.status).toBe("success");
    expect(result.citations.map((citation) => citation.label)).toEqual(["C1", "C2"]);
  });

  it("зберігає внутрішній порожній рядок точного чанка", async () => {
    const scheduleText =
      "Синхронні заняття проходять щовівторка та щочетверга о 18:30.\n\nЗапис публікується наступного дня.";
    const index = {
      ...preparedIndex,
      chunks: preparedIndex.chunks.map((chunk) =>
        chunk.chunkId === "course-handbook-schedule" ? { ...chunk, text: scheduleText } : chunk,
      ),
    };
    const assistant = new RagAssistant(
      new Retriever(index, new PreparedIndexQueryEmbedder()),
      createConversationService(`${scheduleText} [C1]`),
    );

    await expect(
      assistant.answer({
        mode: "session",
        sessionId: "student-1",
        question: "Коли проходять заняття?",
      }),
    ).resolves.toMatchObject({ status: "success", text: `${scheduleText} [C1]` });
  });

  it.each([
    "Синхронні заняття проходять щовівторка та щочетверга о 21:00. Запис публікується наступного дня. [C1]",
    "Кількість занять становить дванадцять на тиждень. [C1]",
    "Синхронні заняття проходять щовівторка та щочетверга о 18:30. Запис публікується наступного дня. [C2]",
    "Синхронні заняття проходять щовівторка та щочетверга о 18:30. Запис публікується наступного дня. Домашнє завдання здається протягом семи календарних днів як Pull Request у навчальному репозиторії. [C1] [C2]",
    "Синхронні заняття проходять щовівторка та щочетверга о 18:30. Запис публікується наступного дня. [C1]\n\nЧас підтверджено з адміністрацією.",
    "[C1]",
  ])("відхиляє факт, який не відтворює власний повний чанк: %s", async (text) => {
    const assistant = new RagAssistant(
      new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()),
      createConversationService(text),
    );

    await expect(
      assistant.answer({
        mode: "session",
        sessionId: "student-1",
        question: "Коли проходять заняття та який дедлайн домашнього завдання?",
      }),
    ).rejects.toBeInstanceOf(GroundingValidationError);
  });

  it("перевіряє grounding до збереження session history і приймає точний чанк", async () => {
    const scheduleText =
      "Синхронні заняття проходять щовівторка та щочетверга о 18:30. Запис публікується наступного дня. [C1]";
    const chatClient: ConversationChatClient = {
      createTurn: vi
        .fn()
        .mockResolvedValueOnce({
          outputText: scheduleText.replace("18:30", "21:00"),
          assistantMessage: { content: "invalid" },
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
        })
        .mockResolvedValueOnce({
          outputText: scheduleText,
          assistantMessage: { content: scheduleText },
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
        }),
    };
    const assistant = new RagAssistant(
      new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()),
      new ConversationManager(chatClient),
    );
    const request = {
      mode: "session" as const,
      sessionId: "student-1",
      question: "Коли проходять заняття?",
    };

    await expect(assistant.answer(request)).rejects.toBeInstanceOf(GroundingValidationError);
    await expect(assistant.answer(request)).resolves.toMatchObject({
      status: "success",
      text: scheduleText,
      citations: [{ label: "C1", chunkId: "course-handbook-schedule" }],
    });
    expect(chatClient.createTurn).toHaveBeenCalledTimes(2);
    expect(chatClient.createTurn).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ history: [] }),
    );
  });

  it("не створює і не зберігає conversation для порушення grounding", async () => {
    const scheduleText =
      "Синхронні заняття проходять щовівторка та щочетверга о 18:30. Запис публікується наступного дня. [C1]";
    const chatClient: ConversationChatClient = {
      createTurn: vi
        .fn()
        .mockResolvedValueOnce({
          outputText: scheduleText.replace("18:30", "21:00"),
          assistantMessage: { content: "invalid" },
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
        })
        .mockResolvedValueOnce({
          outputText: scheduleText,
          assistantMessage: { content: scheduleText },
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
        }),
    };
    const historyStore: ConversationHistoryStore = {
      create: vi.fn().mockResolvedValue("conv-rag-1"),
      load: vi.fn().mockResolvedValue([]),
      save: vi.fn().mockResolvedValue(undefined),
    };
    const assistant = new RagAssistant(
      new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()),
      new ConversationManager(chatClient, historyStore),
    );
    const request = {
      mode: "conversation" as const,
      question: "Коли проходять заняття?",
    };

    await expect(assistant.answer(request)).rejects.toBeInstanceOf(GroundingValidationError);
    expect(historyStore.create).not.toHaveBeenCalled();
    expect(historyStore.save).not.toHaveBeenCalled();
    await expect(assistant.answer(request)).resolves.toMatchObject({
      status: "success",
      text: scheduleText,
      conversationId: "conv-rag-1",
    });
    expect(historyStore.create).toHaveBeenCalledOnce();
    expect(historyStore.save).toHaveBeenCalledOnce();
  });

  it.each([
    "Домашнє завдання здається протягом семи днів.",
    "Домашнє завдання здається протягом семи днів [C9].",
    "Домашнє завдання здається протягом семи днів [C1] [D4].",
  ])("не зберігає conversation із відсутньою або невідомою citation label", async (text) => {
    const turn: ConversationModelTurn = {
      outputText: text,
      assistantMessage: { content: text },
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
    };
    const chatClient: ConversationChatClient = {
      createTurn: vi.fn().mockResolvedValue(turn),
    };
    const historyStore: ConversationHistoryStore = {
      create: vi.fn().mockResolvedValue("conv-rag-1"),
      load: vi.fn().mockResolvedValue([]),
      save: vi.fn().mockResolvedValue(undefined),
    };
    const assistant = new RagAssistant(
      new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()),
      new ConversationManager(chatClient, historyStore),
    );

    await expect(
      assistant.answer({
        mode: "conversation",
        question: "Який дедлайн домашнього завдання?",
      }),
    ).rejects.toBeInstanceOf(CitationValidationError);
    expect(historyStore.create).not.toHaveBeenCalled();
    expect(historyStore.save).not.toHaveBeenCalled();
  });

  it("зберігає контрольовану відмову моделі як окремий результат", async () => {
    const assistant = new RagAssistant(
      new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()),
      createConversationService(REFUSAL_MESSAGE),
    );

    const result = await assistant.answer({
      mode: "session",
      sessionId: "student-1",
      question: "Поясни деталі домашнього завдання, яких немає у довіднику.",
    });

    expect(result).toMatchObject({
      status: "refused",
      reason: "insufficient_context",
      metrics: {
        embeddingCallCount: 1,
        modelCallCount: 1,
      },
    });
  });
});
