import { GraphRecursionError, MemorySaver } from "@langchain/langgraph";
import { ChatOpenAI } from "@langchain/openai";
import { describe, expect, it } from "vitest";
import {
  ContentReviewService,
  containsRequiredDiscount,
} from "../src/services/content-review-graph.js";
import { createHighLevelAgentExample } from "../src/services/high-level-agent-example.js";
import { ScriptedDraftGenerator } from "../src/testing/scripted-draft-generator.js";

const topic = "Нова колекція одягу";

describe("createAgent high-level baseline", () => {
  it("створює готовий agent loop з Responses API моделлю окремо від StateGraph", () => {
    const model = new ChatOpenAI({
      model: "~deepseek/deepseek-v4-flash-latest",
      apiKey: "synthetic-test-key",
      configuration: { baseURL: "https://openrouter.ai/api/v1" },
      useResponsesApi: true,
    });
    const agent = createHighLevelAgentExample(model);

    expect(agent.invoke).toBeTypeOf("function");
  });

  it("відхиляє ChatOpenAI без Responses API", () => {
    const model = new ChatOpenAI({
      model: "~deepseek/deepseek-v4-flash-latest",
      apiKey: "synthetic-test-key",
      configuration: { baseURL: "https://openrouter.ai/api/v1" },
    });

    expect(() => createHighLevelAgentExample(model)).toThrow("useResponsesApi=true");
  });
});

describe("containsRequiredDiscount", () => {
  it.each([
    "Знижка 20% діє сьогодні.",
    "Отримати знижку можна в застосунку.",
    "Ціна доступна завдяки знижці.",
    "Розпочався сезон знижок.",
    "Special discount for subscribers.",
  ])("розпізнає окреме ключове слово в тексті: %s", (text) => {
    expect(containsRequiredDiscount(text)).toBe(true);
  });

  it.each(["Без додаткових умов.", "discounted item", "суперзнижка доступна"])(
    "не приймає відсутнє ключове слово або його частину: %s",
    (text) => {
      expect(containsRequiredDiscount(text)).toBe(false);
    },
  );
});

describe("ContentReviewService", () => {
  it("передає AbortSignal з runtime config до інжектованого generator", async () => {
    const controller = new AbortController();
    let receivedSignal: AbortSignal | undefined;
    let markGeneratorStarted: () => void = () => undefined;
    const generatorStarted = new Promise<void>((resolve) => {
      markGeneratorStarted = resolve;
    });
    const service = new ContentReviewService({
      generator: {
        generate: async (_input, signal) => {
          receivedSignal = signal;
          markGeneratorStarted();

          return new Promise<never>((_resolve, reject) => {
            if (signal === undefined) {
              reject(new Error("LangGraph не передав AbortSignal до generator."));
              return;
            }

            const rejectOnAbort = (): void => {
              const error = new Error("Генерацію скасовано.");
              error.name = "AbortError";
              reject(error);
            };

            if (signal.aborted) {
              rejectOnAbort();
              return;
            }

            signal.addEventListener("abort", rejectOnAbort, { once: true });
          });
        },
      },
    });

    const run = service.start(
      { topic, maxAttempts: 2 },
      { threadId: "abort-signal", recursionLimit: 12, signal: controller.signal },
    );

    await generatorStarted;
    controller.abort();

    await expect(run).rejects.toMatchObject({ name: "AbortError" });
    expect(receivedSignal?.aborted).toBe(true);
  });

  it("завершує успішний сценарій після першої перевірки", async () => {
    const generator = new ScriptedDraftGenerator(["Нова колекція та знижка 15%."]);
    const service = new ContentReviewService({ generator });

    const result = await service.start(
      { topic, maxAttempts: 2 },
      { threadId: "success", recursionLimit: 12 },
    );

    expect(result.status).toBe("completed");
    expect(result.state).toMatchObject({
      outcome: "approved",
      attempts: 1,
      hasDiscount: true,
    });
    expect(generator.calls).toHaveLength(1);
  });

  it("призупиняється після невдалої перевірки й повторює генерацію після resume", async () => {
    const generator = new ScriptedDraftGenerator([
      "Нова колекція вже доступна.",
      "Нова колекція зі знижкою 15% уже доступна.",
    ]);
    const service = new ContentReviewService({ generator });
    const options = { threadId: "retry", recursionLimit: 12 };

    const interrupted = await service.start({ topic, maxAttempts: 2 }, options);

    expect(interrupted.status).toBe("approval_required");
    if (interrupted.status !== "approval_required") {
      throw new Error("Очікувалося переривання Human-in-the-loop.");
    }

    expect(interrupted.interrupt).toMatchObject({
      kind: "retry_draft",
      attempt: 1,
      maxAttempts: 2,
    });

    const completed = await service.resume(true, options);

    expect(completed.status).toBe("completed");
    expect(completed.state).toMatchObject({
      outcome: "approved",
      attempts: 2,
      hasDiscount: true,
    });
    expect(generator.calls[1]?.feedback).toContain("окреме слово");
  });

  it("завершує граф після досягнення бізнес-ліміту повторів", async () => {
    const generator = new ScriptedDraftGenerator([
      "Перша чернетка без обов'язкової згадки.",
      "Друга чернетка також без обов'язкової згадки.",
    ]);
    const service = new ContentReviewService({ generator });
    const options = { threadId: "retry-limit", recursionLimit: 12 };

    const interrupted = await service.start({ topic, maxAttempts: 2 }, options);

    expect(interrupted.status).toBe("approval_required");
    const completed = await service.resume(true, options);

    expect(completed.status).toBe("completed");
    expect(completed.state).toMatchObject({
      outcome: "retry_limit_reached",
      attempts: 2,
      hasDiscount: false,
    });
    expect(generator.calls).toHaveLength(2);
  });

  it("не повторює generator після відмови під час resume", async () => {
    const generator = new ScriptedDraftGenerator(["Чернетка без ключового слова."]);
    const service = new ContentReviewService({ generator });
    const options = { threadId: "reject", recursionLimit: 12 };

    const interrupted = await service.start({ topic, maxAttempts: 2 }, options);

    expect(interrupted.status).toBe("approval_required");
    expect(generator.calls).toHaveLength(1);

    const completed = await service.resume(false, options);

    expect(completed.status).toBe("completed");
    expect(completed.state.outcome).toBe("rejected");
    expect(generator.calls).toHaveLength(1);
  });

  it("відновлює checkpoint у новому екземплярі графа з тим самим thread_id", async () => {
    const checkpointer = new MemorySaver();
    const firstGenerator = new ScriptedDraftGenerator(["Чернетка без ключового слова."]);
    const firstService = new ContentReviewService({
      generator: firstGenerator,
      checkpointer,
    });
    const options = { threadId: "restore", recursionLimit: 12 };

    const interrupted = await firstService.start({ topic, maxAttempts: 2 }, options);

    expect(interrupted.status).toBe("approval_required");

    const secondGenerator = new ScriptedDraftGenerator(["Виправлена знижка 10%."]);
    const restoredService = new ContentReviewService({
      generator: secondGenerator,
      checkpointer,
    });
    const restoredState = await restoredService.inspect(options.threadId);

    expect(restoredState).toMatchObject({
      topic,
      attempts: 1,
      outcome: "awaiting_approval",
    });

    const completed = await restoredService.resume(true, options);

    expect(completed.status).toBe("completed");
    expect(completed.state).toMatchObject({
      outcome: "approved",
      attempts: 2,
    });
    expect(firstGenerator.calls).toHaveLength(1);
    expect(secondGenerator.calls).toHaveLength(1);
  });

  it("викидає GraphRecursionError, якщо runtime-ліміт замалий", async () => {
    const service = new ContentReviewService({
      generator: new ScriptedDraftGenerator(["Текст зі знижкою."]),
    });

    await expect(
      service.start({ topic, maxAttempts: 2 }, { threadId: "recursion-limit", recursionLimit: 1 }),
    ).rejects.toBeInstanceOf(GraphRecursionError);
  });
});
