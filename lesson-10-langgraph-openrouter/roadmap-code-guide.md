# Lesson 10 OpenRouter – покроковий roadmap коду

## Мета, цінність та опис проєкту

### 🎯 Мета проєкту

Завершити типізований Content Review workflow на LangGraph: генерація чернетки, перевірка, рішення людини та відновлення того самого стану.

### 💎 Практична цінність застосунку

Перед публікацією текст проходить явні правила перевірки. Якщо потрібне рішення, граф зберігає стан і продовжується після відповіді, не запускаючи workflow заново.

### ⚙️ Що робить застосунок

Starter фізично успадковує завершену Lesson 09 solution, крім свого кореневого README. Roadmap додає 19 унікальних файлів Lesson 10 та повні версії трьох інтеграційних поверхонь. Усі інші успадковані файли залишаються на місці.

## Як користуватися roadmap

Усі команди запускаються з кореня практичного репозиторію. Для нового старту одноразово виконайте `yarn student:init 10 openrouter`; вона створює `my-dev/lesson-10-langgraph-openrouter/` і не перезаписує наявну папку. Нові файли та інтеграційні зміни створюйте лише в цій кандидатній копії. Перевірки `yarn check:lesson10:openrouter:starter` та `yarn check:lesson10:openrouter:solution` стосуються канонічних каталогів, а власну роботу перевіряйте командою `yarn student:check 10 openrouter`. Інструкції для внутрішнього викладацького fixture наведені окремо в [гайді переходу](./dev-migration-guide.md).

В `my-dev/lesson-10-langgraph-openrouter/` створіть файли, позначені як нові. У трьох наявних файлах `src/app.ts`, `src/runtime.ts` і `src/server.ts` повністю замініть вміст відповідними блоками нижче. Ці блоки містять успадковані API й підключають зміни L10.

## Узгодження моделі

Новий Content Review generator використовує успадкований `OPENROUTER_MODEL` і Responses client; ця дельта не додає окремої моделі чи резервного списку для графа. Попередні маршрути можуть використовувати `OPENROUTER_MODEL_FAST` і `OPENROUTER_MODEL_MAIN`; збережіть наявний вибір моделей без змін. Offline тести, eval і smoke використовують детерміновані дані. Live сценарії є окремими й необов’язковими.

## Повні кодові payloads

Кожен блок нижче містить повний файл для зазначеного target. Публічний roadmap є єдиним джерелом коду для студентського та викладацького проходу.

### Крок 01. Створити StateGraph і Content Review service

**Target:** `src/services/content-review-graph.ts` (новий файл Lesson 10).

Оголосіть типізований стан і побудуйте послідовність generator, reviewer та humanApproval. Граф зберігає checkpoint і відновлюється за thread_id.

`MemorySaver` тримає checkpoint лише в пам’яті поточного Node.js процесу. Resume можливий, поки цей saver живий; перезапуск процесу стирає checkpoint. Сховище, що переживає рестарт, не входить до Lesson 10.

```typescript
import {
  Command,
  END,
  INTERRUPT,
  MemorySaver,
  START,
  StateGraph,
  StateSchema,
  interrupt,
  isInterrupted,
  type BaseCheckpointSaver,
} from "@langchain/langgraph";
import type { RunnableConfig } from "@langchain/core/runnables";
import { z } from "zod";

const reviewOutcomeSchema = z.enum([
  "running",
  "awaiting_approval",
  "approved",
  "rejected",
  "retry_limit_reached",
]);

const contentReviewStateFields = {
  topic: z.string().trim().min(1),
  draft: z.string().default(""),
  hasDiscount: z.boolean().default(false),
  feedback: z.string().default(""),
  attempts: z.number().int().nonnegative().default(0),
  maxAttempts: z.number().int().min(1).max(10),
  outcome: reviewOutcomeSchema.default("running"),
};

const contentReviewStateValueSchema = z.object(contentReviewStateFields);

export const ContentReviewState = new StateSchema(contentReviewStateFields);

export type ContentReviewStateValue = typeof ContentReviewState.State;
export type ContentReviewOutcome = z.infer<typeof reviewOutcomeSchema>;
type ContentReviewNode = typeof START | typeof END | "generator" | "reviewer" | "humanApproval";

export interface DraftGeneratorInput {
  topic: string;
  feedback: string;
  attempt: number;
}

export interface DraftGenerator {
  generate(input: DraftGeneratorInput, signal?: AbortSignal): Promise<string>;
}

export interface ContentReviewInterrupt {
  kind: "retry_draft";
  question: string;
  draft: string;
  feedback: string;
  attempt: number;
  maxAttempts: number;
}

export interface ContentReviewDecision {
  shouldRetry: boolean;
}

export type ContentReviewRun =
  | {
      status: "approval_required";
      threadId: string;
      interrupt: ContentReviewInterrupt;
      state: ContentReviewStateValue;
    }
  | {
      status: "completed";
      threadId: string;
      state: ContentReviewStateValue;
    };

export interface ContentReviewStartInput {
  topic: string;
  maxAttempts: number;
}

export interface ContentReviewRunOptions {
  threadId: string;
  recursionLimit?: number;
  signal?: AbortSignal;
}

export interface ContentReviewGraphOptions {
  generator: DraftGenerator;
  checkpointer?: BaseCheckpointSaver;
}

export interface ContentReviewWorkflow {
  start(
    input: ContentReviewStartInput,
    options: ContentReviewRunOptions,
  ): Promise<ContentReviewRun>;
  resume(shouldRetry: boolean, options: ContentReviewRunOptions): Promise<ContentReviewRun>;
}

export const DEFAULT_RECURSION_LIMIT = 12;

export class ContentReviewThreadNotFoundError extends Error {
  public constructor() {
    super("Content Review thread не знайдено або він не очікує рішення.");
    this.name = "ContentReviewThreadNotFoundError";
  }
}

export function containsRequiredDiscount(text: string): boolean {
  return /(?:^|[^\p{L}\p{N}_])(?:зниж(?:к(?:а|у|и|ою|ам|ами|ах)|ці|ок)|discount)(?=$|[^\p{L}\p{N}_])/iu.test(
    text,
  );
}

export function createContentReviewGraph(options: ContentReviewGraphOptions) {
  const generateNode = async (
    state: ContentReviewStateValue,
    config?: RunnableConfig,
  ): Promise<typeof ContentReviewState.Update> => {
    const attempt = state.attempts + 1;
    const draft = (
      await options.generator.generate(
        {
          topic: state.topic,
          feedback: state.feedback,
          attempt,
        },
        config?.signal,
      )
    ).trim();

    if (draft === "") {
      throw new Error("Draft Generator повернув порожній текст.");
    }

    return {
      draft,
      hasDiscount: false,
      attempts: attempt,
      outcome: "running",
    };
  };

  const reviewNode = (state: ContentReviewStateValue): typeof ContentReviewState.Update => {
    const hasDiscount = containsRequiredDiscount(state.draft);

    if (hasDiscount) {
      return {
        hasDiscount: true,
        feedback: "",
        outcome: "approved",
      };
    }

    const retryLimitReached = state.attempts >= state.maxAttempts;

    return {
      hasDiscount: false,
      feedback: "Текст має містити окреме слово «знижка» або «discount».",
      outcome: retryLimitReached ? "retry_limit_reached" : "awaiting_approval",
    };
  };

  const routeAfterReview = (state: ContentReviewStateValue): "humanApproval" | typeof END => {
    return state.outcome === "awaiting_approval" ? "humanApproval" : END;
  };

  const humanApprovalNode = (state: ContentReviewStateValue) => {
    const decision = interrupt<ContentReviewInterrupt, ContentReviewDecision>({
      kind: "retry_draft",
      question: "Повернути чернетку на повторну генерацію?",
      draft: state.draft,
      feedback: state.feedback,
      attempt: state.attempts,
      maxAttempts: state.maxAttempts,
    });

    return new Command({
      update: {
        outcome: decision.shouldRetry ? "running" : "rejected",
      },
      goto: decision.shouldRetry ? "generator" : END,
    });
  };

  return new StateGraph(ContentReviewState)
    .addNode("generator", generateNode)
    .addNode("reviewer", reviewNode)
    .addNode("humanApproval", humanApprovalNode, {
      ends: ["generator", END],
    })
    .addEdge(START, "generator")
    .addEdge("generator", "reviewer")
    .addConditionalEdges("reviewer", routeAfterReview)
    .compile({
      checkpointer: options.checkpointer ?? new MemorySaver(),
    });
}

export type ContentReviewGraph = ReturnType<typeof createContentReviewGraph>;

export class ContentReviewService implements ContentReviewWorkflow {
  private readonly graph: ContentReviewGraph;

  public constructor(options: ContentReviewGraphOptions) {
    this.graph = createContentReviewGraph(options);
  }

  public async start(
    input: ContentReviewStartInput,
    options: ContentReviewRunOptions,
  ): Promise<ContentReviewRun> {
    const runOptions = validateRunOptions(options);
    const initialState = contentReviewStateValueSchema.parse({
      topic: input.topic,
      maxAttempts: input.maxAttempts,
    });
    const output = await this.graph.invoke(initialState, runOptions.config);

    return toContentReviewRun(output, runOptions.threadId);
  }

  public async resume(
    shouldRetry: boolean,
    options: ContentReviewRunOptions,
  ): Promise<ContentReviewRun> {
    const runOptions = validateRunOptions(options);
    const currentState = await this.inspect(runOptions.threadId);

    if (currentState?.outcome !== "awaiting_approval") {
      throw new ContentReviewThreadNotFoundError();
    }

    const output = await this.graph.invoke(
      new Command<ContentReviewDecision, typeof ContentReviewState.Update, ContentReviewNode>({
        resume: { shouldRetry },
      }),
      runOptions.config,
    );

    return toContentReviewRun(output, runOptions.threadId);
  }

  public async inspect(threadId: string): Promise<ContentReviewStateValue | undefined> {
    const normalizedThreadId = threadId.trim();

    if (normalizedThreadId === "") {
      throw new RangeError("threadId не може бути порожнім.");
    }

    const snapshot = await this.graph.getState({
      configurable: {
        thread_id: normalizedThreadId,
      },
    });

    return contentReviewStateValueSchema.safeParse(snapshot.values).data;
  }
}

function validateRunOptions(options: ContentReviewRunOptions): {
  threadId: string;
  config: {
    configurable: {
      thread_id: string;
    };
    recursionLimit: number;
    signal?: AbortSignal;
  };
} {
  const threadId = options.threadId.trim();
  const recursionLimit = options.recursionLimit ?? DEFAULT_RECURSION_LIMIT;

  if (threadId === "") {
    throw new RangeError("threadId не може бути порожнім.");
  }

  if (!Number.isInteger(recursionLimit) || recursionLimit < 1) {
    throw new RangeError("recursionLimit має бути додатним цілим числом.");
  }

  return {
    threadId,
    config: {
      configurable: {
        thread_id: threadId,
      },
      recursionLimit,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    },
  };
}

function toContentReviewRun(output: unknown, threadId: string): ContentReviewRun {
  const state = contentReviewStateValueSchema.parse(output);

  if (!isInterrupted<ContentReviewInterrupt>(output)) {
    return {
      status: "completed",
      threadId,
      state,
    };
  }

  const pendingInterrupt = output[INTERRUPT][0]?.value;

  if (pendingInterrupt === undefined) {
    throw new Error("LangGraph повернув interrupt без payload.");
  }

  return {
    status: "approval_required",
    threadId,
    interrupt: pendingInterrupt,
    state,
  };
}
```

### Крок 02. Додати детермінований generator для офлайн-сценаріїв

**Target:** `src/testing/scripted-draft-generator.ts` (новий файл Lesson 10).

ScriptedDraftGenerator дозволяє перевіряти маршрути графа без model API та мережі.

```typescript
import type { DraftGenerator, DraftGeneratorInput } from "../services/content-review-graph.js";

export class ScriptedDraftGenerator implements DraftGenerator {
  public readonly calls: DraftGeneratorInput[] = [];
  private nextDraftIndex = 0;

  public constructor(private readonly drafts: readonly string[]) {
    if (drafts.length === 0) {
      throw new RangeError("ScriptedDraftGenerator потребує хоча б одну чернетку.");
    }
  }

  public async generate(input: DraftGeneratorInput): Promise<string> {
    const draft = this.drafts[this.nextDraftIndex];

    if (draft === undefined) {
      throw new Error("ScriptedDraftGenerator не має наступної записаної відповіді.");
    }

    this.calls.push({ ...input });
    this.nextDraftIndex += 1;
    return draft;
  }
}
```

### Крок 03. Показати high-level createAgent для порівняння

**Target:** `src/services/high-level-agent-example.ts` (новий файл Lesson 10).

Цей короткий приклад показує createAgent як high-level API. Основний workflow заняття й далі використовує явний StateGraph.

```typescript
import type { ChatOpenAI } from "@langchain/openai";
import { createAgent } from "langchain";

export function createHighLevelAgentExample(model: ChatOpenAI) {
  if (model.useResponsesApi !== true) {
    throw new Error("createAgent приклад потребує ChatOpenAI з useResponsesApi=true.");
  }

  return createAgent({
    model,
    tools: [],
    systemPrompt:
      "Відповідати стисло. Цей high-level agent loop використовується лише для порівняння зі StateGraph.",
  });
}
```

### Крок 04. Перевірити вузли та переходи графа

**Target:** `tests/content-review-graph.test.ts` (новий файл Lesson 10).

Тести фіксують успішний шлях, паузу для людини, повтор, відмову, ліміт і відновлення checkpoint.

```typescript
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
```

### Крок 05. Підключити OpenRouter Draft Generator

**Target:** `src/services/openrouter-draft-generator.ts` (новий файл Lesson 10).

Адаптер використовує успадкований Responses client і єдине налаштування OPENROUTER_MODEL.

```typescript
import type OpenAI from "openai";
import { DEFAULT_REASONING_EFFORT, type ReasoningEffort } from "../config/openrouter.js";
import type { DraftGenerator, DraftGeneratorInput } from "./content-review-graph.js";

export interface OpenRouterDraftGeneratorUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface OpenRouterDraftGeneratorObservation {
  requestedModel: string;
  responseModel: string;
  usage: OpenRouterDraftGeneratorUsage | null;
  latencyMs: number;
}

export interface OpenRouterDraftGeneratorOptions {
  modelName: string;
  maxOutputTokens: number;
  reasoningEffort?: ReasoningEffort;
  onResponse?: (observation: OpenRouterDraftGeneratorObservation) => void;
}

type OpenRouterResponseRequest = Omit<
  OpenAI.Responses.ResponseCreateParamsNonStreaming,
  "reasoning" | "tools" | "models"
> & {
  provider?: { require_parameters: true };
  reasoning?: { effort: ReasoningEffort; exclude: true };
};

export class OpenRouterDraftGenerator implements DraftGenerator {
  public constructor(
    private readonly client: OpenAI,
    private readonly options: OpenRouterDraftGeneratorOptions,
  ) {
    validateOptions(options);
  }

  public async generate(input: DraftGeneratorInput, signal?: AbortSignal): Promise<string> {
    const revisionContext =
      input.feedback === "" ? "Це перша версія тексту." : `Попереднє зауваження: ${input.feedback}`;

    const request: OpenRouterResponseRequest = {
      model: this.options.modelName,
      instructions: [
        "Роль: автор короткого рекламного тексту українською мовою.",
        "Повернути лише готовий текст без пояснень і службових позначок.",
        "Не вигадувати ціни, дати або умови, яких немає у вхідних даних.",
      ].join(" "),
      input: [`Тема: ${input.topic}`, `Номер спроби: ${input.attempt}`, revisionContext].join("\n"),
      max_output_tokens: this.options.maxOutputTokens,
      store: false,
      provider: { require_parameters: true },
      reasoning: {
        effort: this.options.reasoningEffort ?? DEFAULT_REASONING_EFFORT,
        exclude: true,
      },
    };

    const startedAt = Date.now();
    const requestOptions = {
      ...(signal === undefined ? {} : { signal }),
      headers: { "X-OpenRouter-Metadata": "enabled" },
    };

    const response = await this.client.responses.create(
      request as OpenAI.Responses.ResponseCreateParamsNonStreaming,
      requestOptions,
    );

    const latencyMs = Date.now() - startedAt;

    this.options.onResponse?.({
      requestedModel: this.options.modelName,
      responseModel: response.model || this.options.modelName,
      usage: response.usage
        ? {
            inputTokens: response.usage.input_tokens,
            outputTokens: response.usage.output_tokens,
            totalTokens: response.usage.total_tokens,
          }
        : null,
      latencyMs,
    });

    if (response.status === "failed") {
      throw new Error(
        `OpenRouter не завершив генерацію чернетки: ${response.error?.code ?? "unknown"}.`,
      );
    }

    if (response.status === "incomplete") {
      throw new Error(
        `OpenRouter повернув незавершену чернетку: ${response.incomplete_details?.reason ?? "unknown"}.`,
      );
    }

    if (response.status !== "completed") {
      throw new Error(`OpenRouter повернув неочікуваний статус чернетки: ${response.status}.`);
    }

    const refusal = response.output
      .filter((item) => item.type === "message")
      .flatMap((item) => item.content)
      .find((item) => item.type === "refusal");

    if (refusal !== undefined) {
      throw new Error("OpenRouter відхилив запит на генерацію чернетки.");
    }

    const draft = (response.output_text ?? "").trim();

    if (draft === "") {
      throw new Error("OpenRouter повернув порожню чернетку.");
    }

    return draft;
  }
}

function validateOptions(options: OpenRouterDraftGeneratorOptions): void {
  if (options.modelName.trim() === "") {
    throw new Error("OpenRouterDraftGenerator потребує налаштований modelName.");
  }

  if (!Number.isInteger(options.maxOutputTokens) || options.maxOutputTokens < 1) {
    throw new RangeError("maxOutputTokens має бути додатним цілим числом.");
  }
}
```

### Крок 06. Перевірити контракт запиту до OpenRouter

**Target:** `tests/openrouter-draft-generator.test.ts` (новий файл Lesson 10).

Тести ізолюють побудову запиту та спільну модель, не виконуючи live-запит.

```typescript
import type OpenAI from "openai";
import { describe, expect, it, vi } from "vitest";
import {
  OpenRouterDraftGenerator,
  type OpenRouterDraftGeneratorObservation,
} from "../src/services/openrouter-draft-generator.js";

describe("OpenRouterDraftGenerator", () => {
  it("формує валідний Responses API запит з однією моделлю", async () => {
    let capturedRequest: unknown;
    let capturedOptions: unknown;

    const fakeClient = {
      responses: {
        create: vi.fn(async (request: unknown, options: unknown) => {
          capturedRequest = request;
          capturedOptions = options;
          return {
            status: "completed",
            model: "deepseek/deepseek-v4-flash-20260215",
            output_text: "Нова колекція зі знижкою 10%.",
            output: [
              {
                type: "message",
                content: [{ type: "output_text", text: "Нова колекція зі знижкою 10%." }],
              },
            ],
            usage: {
              input_tokens: 50,
              output_tokens: 20,
              total_tokens: 70,
            },
          };
        }),
      },
    } as unknown as OpenAI;

    const observations: OpenRouterDraftGeneratorObservation[] = [];
    const controller = new AbortController();
    const generator = new OpenRouterDraftGenerator(fakeClient, {
      modelName: "~deepseek/deepseek-v4-flash-latest",
      maxOutputTokens: 1600,
      reasoningEffort: "low",
      onResponse: (obs) => observations.push(obs),
    });

    const draft = await generator.generate(
      {
        topic: "Нова колекція одягу",
        feedback: "Додати знижку",
        attempt: 2,
      },
      controller.signal,
    );

    expect(draft).toBe("Нова колекція зі знижкою 10%.");
    expect(fakeClient.responses.create).toHaveBeenCalledOnce();

    const req = capturedRequest as Record<string, unknown>;
    expect(req.model).toBe("~deepseek/deepseek-v4-flash-latest");
    expect("models" in req).toBe(false);
    expect(req.max_output_tokens).toBe(1600);
    expect(req.store).toBe(false);
    expect(req.provider).toEqual({ require_parameters: true });
    expect(req.reasoning).toEqual({ effort: "low", exclude: true });
    expect(req.instructions).toContain("Роль: автор короткого рекламного тексту");
    expect(req.input).toContain("Тема: Нова колекція одягу");
    expect(req.input).toContain("Номер спроби: 2");
    expect(req.input).toContain("Попереднє зауваження: Додати знижку");

    const opt = capturedOptions as Record<string, unknown>;
    expect(opt.headers).toEqual({ "X-OpenRouter-Metadata": "enabled" });
    expect(opt.signal).toBe(controller.signal);

    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({
      requestedModel: "~deepseek/deepseek-v4-flash-latest",
      responseModel: "deepseek/deepseek-v4-flash-20260215",
      usage: {
        inputTokens: 50,
        outputTokens: 20,
        totalTokens: 70,
      },
    });
  });

  it("викидає помилку для невдалого статусу генерації", async () => {
    const fakeClient = {
      responses: {
        create: vi.fn(async () => ({
          status: "failed",
          error: { code: "rate_limit_exceeded" },
        })),
      },
    } as unknown as OpenAI;

    const generator = new OpenRouterDraftGenerator(fakeClient, {
      modelName: "~deepseek/deepseek-v4-flash-latest",
      maxOutputTokens: 800,
    });

    await expect(generator.generate({ topic: "Тест", feedback: "", attempt: 1 })).rejects.toThrow(
      "OpenRouter не завершив генерацію чернетки: rate_limit_exceeded.",
    );
  });

  it("викидає помилку для незавершеної чернетки", async () => {
    const fakeClient = {
      responses: {
        create: vi.fn(async () => ({
          status: "incomplete",
          incomplete_details: { reason: "max_output_tokens" },
        })),
      },
    } as unknown as OpenAI;

    const generator = new OpenRouterDraftGenerator(fakeClient, {
      modelName: "~deepseek/deepseek-v4-flash-latest",
      maxOutputTokens: 800,
    });

    await expect(generator.generate({ topic: "Тест", feedback: "", attempt: 1 })).rejects.toThrow(
      "OpenRouter повернув незавершену чернетку: max_output_tokens.",
    );
  });

  it("викидає помилку при відмові моделі (refusal)", async () => {
    const fakeClient = {
      responses: {
        create: vi.fn(async () => ({
          status: "completed",
          output: [
            {
              type: "message",
              content: [{ type: "refusal", refusal: "I cannot write ads for this topic." }],
            },
          ],
          output_text: "",
        })),
      },
    } as unknown as OpenAI;

    const generator = new OpenRouterDraftGenerator(fakeClient, {
      modelName: "~deepseek/deepseek-v4-flash-latest",
      maxOutputTokens: 800,
    });

    await expect(generator.generate({ topic: "Тест", feedback: "", attempt: 1 })).rejects.toThrow(
      "OpenRouter відхилив запит на генерацію чернетки.",
    );
  });

  it("викидає помилку для порожньої чернетки", async () => {
    const fakeClient = {
      responses: {
        create: vi.fn(async () => ({
          status: "completed",
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: "   " }],
            },
          ],
          output_text: "   ",
        })),
      },
    } as unknown as OpenAI;

    const generator = new OpenRouterDraftGenerator(fakeClient, {
      modelName: "~deepseek/deepseek-v4-flash-latest",
      maxOutputTokens: 800,
    });

    await expect(generator.generate({ topic: "Тест", feedback: "", attempt: 1 })).rejects.toThrow(
      "OpenRouter повернув порожню чернетку.",
    );
  });

  it("валідує вхідні options під час конструювання", () => {
    const fakeClient = {} as unknown as OpenAI;

    expect(
      () =>
        new OpenRouterDraftGenerator(fakeClient, {
          modelName: "   ",
          maxOutputTokens: 800,
        }),
    ).toThrow("OpenRouterDraftGenerator потребує налаштований modelName.");

    expect(
      () =>
        new OpenRouterDraftGenerator(fakeClient, {
          modelName: "test-model",
          maxOutputTokens: 0,
        }),
    ).toThrow("maxOutputTokens має бути додатним цілим числом.");
  });
});
```

### Крок 07. Підключити start і decision routes

**Target:** `src/app.ts` (інтеграційний файл, який зберігає успадковані API та підключає нову дельту).

Інтеграційний код зберігає успадковані API та додає старт workflow і відновлення після рішення.

```typescript
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { InputGuardrailTripwireTriggered } from "@openai/agents";
import { GraphRecursionError } from "@langchain/langgraph";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { calculateCost, MODEL_PRICES, type ModelPricing } from "./config/pricing.js";
import { createApiError, DocumentAiError, type ApiErrorResponse } from "./lib/errors.js";
import { calculateCacheHitRate, extractUsageMetrics } from "./lib/metrics.js";
import { sendSseHeaders, writeSseEvent } from "./lib/sse.js";
import { AgentRequestSchema } from "./schemas/agent-request.js";
import { DocumentRequestSchema } from "./schemas/document-request.js";
import type { Extraction } from "./schemas/extraction.js";
import type { DocumentAi } from "./services/document-ai.js";
import type { AgentRunResult, ToolCallingAgent } from "./services/tool-calling-agent.js";
import {
  ConversationMessageRequestSchema,
  ConversationResetRequestSchema,
} from "./schemas/conversation-request.js";
import type {
  ConversationRunResult,
  ConversationService,
} from "./services/conversation-manager.js";
import { RagRequestSchema } from "./schemas/rag-request.js";
import type { RagRunResult, RagService } from "./services/rag-assistant.js";
import type { AgentLoopResult, AgentLoopService } from "./services/agent-loop.js";
import type { ReportWorkflowResult, ReportWorkflowService } from "./services/report-workflow.js";
import {
  PendingApprovalConflictError,
  PendingApprovalIndeterminateError,
  PendingApprovalNotFoundError,
  ReportReviewLimitReachedError,
  type ReportAgentService,
  type ReportAgentTurn,
} from "./services/agents-sdk-report.js";
import {
  ContentReviewThreadNotFoundError,
  DEFAULT_RECURSION_LIMIT,
  type ContentReviewRun,
  type ContentReviewWorkflow,
} from "./services/content-review-graph.js";

const reportAgentRequestSchema = z.object({
  message: z.string().trim().min(1).max(2_000),
  sessionId: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[A-Za-z0-9_-]+$/),
});

const approvalDecisionSchema = z.object({
  approved: z.boolean(),
});

const contentReviewStartSchema = z.object({
  topic: z.string().trim().min(1).max(500),
  maxAttempts: z.number().int().min(1).max(10).default(2),
  threadId: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});

const contentReviewDecisionSchema = z.object({
  shouldRetry: z.boolean(),
});

export interface AppDependencies {
  ai: DocumentAi;
  toolAgent?: ToolCallingAgent;
  now?: () => number;
  prices?: Readonly<Record<string, ModelPricing>>;
}

export interface Lesson04AppDependencies extends AppDependencies {
  mcpAgent?: ToolCallingAgent;
}

export interface Lesson05OpenRouterAppDependencies extends Lesson04AppDependencies {
  conversationManager?: ConversationService;
}

export interface Lesson06OpenRouterAppDependencies extends Lesson05OpenRouterAppDependencies {
  ragAssistant?: RagService;
}

export interface Lesson07OpenRouterAppDependencies extends Lesson06OpenRouterAppDependencies {
  agentLoop?: AgentLoopService;
  reportWorkflow?: ReportWorkflowService;
}

export interface Lesson09OpenRouterAppDependencies extends Lesson07OpenRouterAppDependencies {
  reportAgent?: ReportAgentService;
}

export interface Lesson10OpenRouterAppDependencies extends Lesson09OpenRouterAppDependencies {
  contentReview?: ContentReviewWorkflow;
}

export interface ExtractionApiResponse {
  data: Extraction;
  usage: ReturnType<typeof extractUsageMetrics>;
  metrics: {
    model: string;
    totalLatencyMs: number;
    cacheHitRate: number;
  } & ReturnType<typeof calculateCost>;
}

type StreamTerminalState = "pending" | "completed" | "incomplete" | "failed" | "refused";

type HttpErrorLike = {
  status?: number;
  type?: string;
};

function isHttpErrorLike(error: unknown): error is HttpErrorLike {
  return typeof error === "object" && error !== null;
}

function describeStreamFailure(reason: string): { code: string; message: string } {
  if (reason === "rate_limit_exceeded" || reason === "429") {
    return {
      code: "UPSTREAM_RATE_LIMITED",
      message: "OpenRouter тимчасово обмежив частоту запитів.",
    };
  }

  if (reason === "timeout") {
    return {
      code: "GATEWAY_TIMEOUT",
      message: "Перевищено час очікування відповіді OpenRouter API.",
    };
  }

  if (reason === "provider_overloaded") {
    return {
      code: "UPSTREAM_UNAVAILABLE",
      message: "OpenRouter або провайдер моделі тимчасово недоступний.",
    };
  }

  if (reason === "refusal" || reason === "content_policy_violation") {
    return { code: "REQUEST_REFUSED", message: "Модель відхилила запит." };
  }

  return { code: "RESPONSE_FAILED", message: "Не вдалося виконати генерацію." };
}

export function createApp(dependencies: Lesson10OpenRouterAppDependencies): Express {
  const app = express();
  const now = dependencies.now ?? (() => performance.now());
  const prices = dependencies.prices ?? MODEL_PRICES;

  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));

  app.get("/health", (_request, response) => {
    response.json({ status: "ok" });
  });

  app.post(
    "/api/agent",
    async (
      request: Request,
      response: Response<AgentRunResult | ApiErrorResponse>,
      next: NextFunction,
    ): Promise<void> => {
      const parsedRequest = AgentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.toolAgent) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Tool-calling runtime не налаштовано."));
        return;
      }

      try {
        response.json(await dependencies.toolAgent.run(parsedRequest.data.message));
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/api/agent/research",
    async (
      request: Request,
      response: Response<AgentRunResult | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = AgentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.mcpAgent) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "MCP runtime не налаштовано."));
        return;
      }

      try {
        response.json(await dependencies.mcpAgent.run(parsedRequest.data.message));
      } catch (error: unknown) {
        console.error("[MCP Agent Error]", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        response
          .status(502)
          .json(createApiError("MCP_AGENT_ERROR", "Не вдалося виконати MCP-запит."));
      }
    },
  );

  app.post(
    "/api/documents/extract",
    async (
      request: Request,
      response: Response<ExtractionApiResponse | ApiErrorResponse>,
      next: NextFunction,
    ): Promise<void> => {
      const parsedRequest = DocumentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      const startedAt = now();

      try {
        const result = await dependencies.ai.extract(parsedRequest.data.content);
        const usage = extractUsageMetrics(result.usage);
        const cacheHitRate = calculateCacheHitRate(usage.inputTokens, usage.cachedTokens);

        response.json({
          data: result.data,
          usage,
          metrics: {
            model: result.model,
            totalLatencyMs: Math.max(0, Math.round(now() - startedAt)),
            cacheHitRate,
            ...calculateCost(result.model, usage, prices, result.usage?.provider_cost_usd),
          },
        });
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/api/documents/summary/stream",
    async (request: Request, response: Response<ApiErrorResponse | void>): Promise<void> => {
      const parsedRequest = DocumentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      const controller = new AbortController();
      const abortIfOpen = (): void => {
        if (!response.writableEnded) {
          controller.abort();
        }
      };

      request.once("aborted", abortIfOpen);
      response.once("close", abortIfOpen);

      const startedAt = now();
      let firstDeltaAt: number | null = null;
      let terminalState: StreamTerminalState = "pending";

      sendSseHeaders(response);

      try {
        for await (const event of dependencies.ai.streamSummary(
          parsedRequest.data.content,
          controller.signal,
        )) {
          if (controller.signal.aborted || response.writableEnded) {
            return;
          }

          switch (event.type) {
            case "delta":
              firstDeltaAt ??= now();
              writeSseEvent(response, "delta", { delta: event.delta });
              break;

            case "refused":
              terminalState = "refused";
              break;

            case "incomplete":
              terminalState = "incomplete";
              writeSseEvent(response, "error", {
                code: "INCOMPLETE_RESPONSE",
                message: "Генерацію не було завершено.",
                reason: event.reason,
              });
              break;

            case "failed": {
              terminalState = "failed";
              const failure = describeStreamFailure(event.reason);
              writeSseEvent(response, "error", {
                ...failure,
                reason: event.reason,
              });
              break;
            }

            case "completed": {
              terminalState = terminalState === "refused" ? "refused" : "completed";
              const usage = extractUsageMetrics(event.usage);
              const totalLatencyMs = Math.max(0, Math.round(now() - startedAt));
              const ttftMs =
                firstDeltaAt === null ? null : Math.max(0, Math.round(firstDeltaAt - startedAt));

              writeSseEvent(response, "usage", {
                usage,
                metrics: {
                  model: event.model,
                  ttftMs,
                  totalLatencyMs,
                  cacheHitRate: calculateCacheHitRate(usage.inputTokens, usage.cachedTokens),
                  ...calculateCost(event.model, usage, prices, event.usage?.provider_cost_usd),
                },
              });
              break;
            }
          }

          if (terminalState === "incomplete" || terminalState === "failed") {
            break;
          }
        }

        if (controller.signal.aborted || response.writableEnded) {
          return;
        }

        if (terminalState === "completed") {
          writeSseEvent(response, "done", { status: "completed" });
        } else if (terminalState === "refused") {
          writeSseEvent(response, "error", {
            code: "REQUEST_REFUSED",
            message: "Модель відхилила запит.",
          });
        } else if (terminalState === "pending") {
          writeSseEvent(response, "error", {
            code: "STREAM_ENDED_UNEXPECTEDLY",
            message: "Потік завершився без термінальної події.",
          });
        }

        response.end();
      } catch (error) {
        if (controller.signal.aborted || response.writableEnded) {
          return;
        }

        const mapped =
          error instanceof DocumentAiError
            ? error
            : new DocumentAiError("STREAM_ERROR", "Помилка потокової передачі.", 502);

        writeSseEvent(response, "error", {
          code: mapped.code,
          message: mapped.message,
        });
        response.end();
      } finally {
        request.off("aborted", abortIfOpen);
        response.off("close", abortIfOpen);
      }
    },
  );

  app.post(
    "/api/agent/conversation",
    async (
      request: Request,
      response: Response<ConversationRunResult | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = ConversationMessageRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.conversationManager) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Conversation runtime не налаштовано."));
        return;
      }

      try {
        response.json(await dependencies.conversationManager.send(parsedRequest.data));
      } catch (error: unknown) {
        console.error("[OpenRouter Conversation Error]", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        response
          .status(502)
          .json(createApiError("CONVERSATION_ERROR", "Не вдалося продовжити розмову."));
      }
    },
  );

  app.post(
    "/api/agent/conversation/reset",
    (
      request: Request,
      response: Response<{ status: "success"; reset: boolean } | ApiErrorResponse>,
    ): void => {
      const parsedRequest = ConversationResetRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.conversationManager) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Conversation runtime не налаштовано."));
        return;
      }

      response.json({
        status: "success",
        reset: dependencies.conversationManager.resetSession(parsedRequest.data.sessionId),
      });
    },
  );

  app.post(
    "/api/agent/rag",
    async (
      request: Request,
      response: Response<RagRunResult | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = RagRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError("INVALID_INPUT", "Невалідний RAG-запит.", parsedRequest.error.flatten()),
          );
        return;
      }

      if (!dependencies.ragAssistant) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "RAG runtime не налаштовано."));
        return;
      }

      try {
        response.json(await dependencies.ragAssistant.answer(parsedRequest.data));
      } catch (error: unknown) {
        console.error("[RAG Error]", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        response
          .status(502)
          .json(createApiError("RAG_ERROR", "Не вдалося виконати grounded RAG-запит."));
      }
    },
  );

  app.post(
    "/api/agent/loop",
    async (
      request: Request,
      response: Response<AgentLoopResult | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = AgentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит Agent Loop.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.agentLoop) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Agent Loop runtime не налаштовано."));
        return;
      }

      const controller = new AbortController();
      const abortRequest = (): void => controller.abort();
      const abortDisconnectedResponse = (): void => {
        if (!response.writableEnded) {
          controller.abort();
        }
      };

      request.once("aborted", abortRequest);
      response.once("close", abortDisconnectedResponse);

      try {
        const result = await dependencies.agentLoop.run(
          parsedRequest.data.message,
          controller.signal,
        );

        if (!response.destroyed) {
          response.json(result);
        }
      } catch (error: unknown) {
        console.error("[Agent Loop Error]", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });

        if (!response.destroyed) {
          response
            .status(502)
            .json(createApiError("AGENT_LOOP_ERROR", "Не вдалося виконати Agent Loop."));
        }
      } finally {
        request.off("aborted", abortRequest);
        response.off("close", abortDisconnectedResponse);
      }
    },
  );

  app.post(
    "/api/workflow/report",
    async (
      request: Request,
      response: Response<ReportWorkflowResult | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = AgentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит Report Workflow.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.reportWorkflow) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Report Workflow runtime не налаштовано."));
        return;
      }

      const controller = new AbortController();
      const abortRequest = (): void => controller.abort();
      const abortDisconnectedResponse = (): void => {
        if (!response.writableEnded) controller.abort();
      };
      request.once("aborted", abortRequest);
      response.once("close", abortDisconnectedResponse);

      try {
        const result = await dependencies.reportWorkflow.run(
          parsedRequest.data.message,
          controller.signal,
        );
        if (!response.destroyed) response.json(result);
      } catch (error: unknown) {
        console.error("[Report Workflow Error]", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        if (!response.destroyed) {
          response
            .status(502)
            .json(createApiError("REPORT_WORKFLOW_ERROR", "Не вдалося створити звіт."));
        }
      } finally {
        request.off("aborted", abortRequest);
        response.off("close", abortDisconnectedResponse);
      }
    },
  );

  app.post(
    "/api/agents/report",
    async (
      request: Request,
      response: Response<ReportAgentTurn | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = reportAgentRequestSchema.safeParse(request.body);
      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит Agents SDK workflow.",
              parsedRequest.error.flatten(),
            ),
          );
        return;
      }

      if (dependencies.reportAgent === undefined) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Agents SDK runtime не налаштовано."));
        return;
      }

      const controller = new AbortController();
      const abortRequest = (): void => controller.abort();
      const abortDisconnectedResponse = (): void => {
        if (!response.writableEnded) controller.abort();
      };
      request.once("aborted", abortRequest);
      response.once("close", abortDisconnectedResponse);

      try {
        const result = await dependencies.reportAgent.start(
          parsedRequest.data.message,
          parsedRequest.data.sessionId,
          controller.signal,
        );
        if (!response.destroyed) {
          response.status(result.status === "approval_required" ? 202 : 200).json(result);
        }
      } catch (error: unknown) {
        sendAgentError(response, error);
      } finally {
        request.off("aborted", abortRequest);
        response.off("close", abortDisconnectedResponse);
      }
    },
  );

  app.post(
    "/api/agents/report/:runId/decision",
    async (
      request: Request,
      response: Response<ReportAgentTurn | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedDecision = approvalDecisionSchema.safeParse(request.body);
      const runId = request.params.runId;
      if (!parsedDecision.success || typeof runId !== "string" || runId.trim() === "") {
        response
          .status(400)
          .json(createApiError("INVALID_INPUT", "Невалідне рішення Human Approval."));
        return;
      }

      if (dependencies.reportAgent === undefined) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Agents SDK runtime не налаштовано."));
        return;
      }

      try {
        const result = await dependencies.reportAgent.decide(runId, parsedDecision.data.approved);
        response.status(result.status === "approval_required" ? 202 : 200).json(result);
      } catch (error: unknown) {
        sendAgentError(response, error);
      }
    },
  );

  app.post(
    "/api/workflows/content-review",
    async (request: Request, response: Response<ContentReviewRun | ApiErrorResponse>) => {
      const parsed = contentReviewStartSchema.safeParse(request.body);
      if (!parsed.success) {
        response
          .status(400)
          .json(createApiError("INVALID_INPUT", "Невалідний запит Content Review workflow."));
        return;
      }
      if (dependencies.contentReview === undefined) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "LangGraph runtime не налаштовано."));
        return;
      }

      const threadId = parsed.data.threadId ?? randomUUID();
      const abortScope = createRequestAbortScope(request, response);
      try {
        const result = await dependencies.contentReview.start(
          { topic: parsed.data.topic, maxAttempts: parsed.data.maxAttempts },
          { threadId, recursionLimit: DEFAULT_RECURSION_LIMIT, signal: abortScope.signal },
        );
        if (!response.destroyed) {
          response.status(result.status === "approval_required" ? 202 : 200).json(result);
        }
      } catch (error: unknown) {
        sendContentReviewError(response, error);
      } finally {
        abortScope.detach();
      }
    },
  );

  app.post(
    "/api/workflows/content-review/:threadId/decision",
    async (request: Request, response: Response<ContentReviewRun | ApiErrorResponse>) => {
      const parsedDecision = contentReviewDecisionSchema.safeParse(request.body);
      const parsedThreadId = z
        .string()
        .trim()
        .min(1)
        .max(80)
        .regex(/^[A-Za-z0-9_-]+$/)
        .safeParse(request.params.threadId);
      if (!parsedDecision.success || !parsedThreadId.success) {
        response
          .status(400)
          .json(createApiError("INVALID_INPUT", "Невалідне рішення Content Review workflow."));
        return;
      }
      if (dependencies.contentReview === undefined) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "LangGraph runtime не налаштовано."));
        return;
      }

      const abortScope = createRequestAbortScope(request, response);
      try {
        const result = await dependencies.contentReview.resume(parsedDecision.data.shouldRetry, {
          threadId: parsedThreadId.data,
          recursionLimit: DEFAULT_RECURSION_LIMIT,
          signal: abortScope.signal,
        });
        if (!response.destroyed) {
          response.status(result.status === "approval_required" ? 202 : 200).json(result);
        }
      } catch (error: unknown) {
        sendContentReviewError(response, error);
      } finally {
        abortScope.detach();
      }
    },
  );

  app.use(
    (
      error: unknown,
      _request: Request,
      response: Response<ApiErrorResponse>,
      next: NextFunction,
    ): void => {
      if (response.headersSent) {
        next(error);
        return;
      }

      if (error instanceof DocumentAiError) {
        response.status(error.statusCode).json(createApiError(error.code, error.message));
        return;
      }

      if (isHttpErrorLike(error) && error.status === 413) {
        response
          .status(413)
          .json(createApiError("PAYLOAD_TOO_LARGE", "Тіло запиту перевищує дозволений розмір."));
        return;
      }

      if (
        error instanceof SyntaxError &&
        isHttpErrorLike(error) &&
        error.status === 400 &&
        error.type === "entity.parse.failed"
      ) {
        response
          .status(400)
          .json(createApiError("MALFORMED_JSON", "Тіло запиту містить невалідний JSON."));
        return;
      }

      response
        .status(500)
        .json(createApiError("INTERNAL_SERVER_ERROR", "Внутрішня помилка сервера."));
    },
  );

  return app;
}

function sendAgentError(
  response: Response<ReportAgentTurn | ApiErrorResponse>,
  error: unknown,
): void {
  console.error("[Agents SDK Workflow Error]", {
    errorName: error instanceof Error ? error.name : "UnknownError",
  });

  if (response.destroyed) return;
  if (error instanceof InputGuardrailTripwireTriggered) {
    response
      .status(400)
      .json(createApiError("GUARDRAIL_BLOCKED", "Input guardrail заблокував запит."));
  } else if (error instanceof PendingApprovalNotFoundError) {
    response.status(404).json(createApiError("APPROVAL_NOT_FOUND", error.message));
  } else if (error instanceof PendingApprovalConflictError) {
    response.status(409).json(createApiError("APPROVAL_CONFLICT", error.message));
  } else if (error instanceof PendingApprovalIndeterminateError) {
    response.status(409).json(createApiError("APPROVAL_INDETERMINATE", error.message));
  } else if (error instanceof ReportReviewLimitReachedError) {
    response
      .status(409)
      .json(
        createApiError(
          "REPORT_REVIEW_LIMIT_REACHED",
          "Reviewer не схвалив звіт у встановленій кількості спроб.",
        ),
      );
  } else {
    response
      .status(502)
      .json(createApiError("AGENTS_SDK_ERROR", "Не вдалося виконати Agents SDK workflow."));
  }
}

function sendContentReviewError(
  response: Response<ContentReviewRun | ApiErrorResponse>,
  error: unknown,
): void {
  if (response.destroyed) return;
  console.error("[LangGraph Content Review Error]", {
    errorName: error instanceof Error ? error.name : "UnknownError",
  });
  if (error instanceof ContentReviewThreadNotFoundError) {
    response.status(404).json(createApiError("THREAD_NOT_FOUND", error.message));
  } else if (error instanceof GraphRecursionError) {
    response
      .status(422)
      .json(createApiError("GRAPH_RECURSION_LIMIT", "LangGraph перевищив recursionLimit."));
  } else {
    response
      .status(502)
      .json(createApiError("LANGGRAPH_ERROR", "Не вдалося виконати Content Review workflow."));
  }
}

function createRequestAbortScope(
  request: Request,
  response: Response,
): { signal: AbortSignal; detach: () => void } {
  const controller = new AbortController();
  const abortRequest = (): void => controller.abort();
  const abortDisconnectedResponse = (): void => {
    if (!response.writableEnded) controller.abort();
  };
  request.once("aborted", abortRequest);
  response.once("close", abortDisconnectedResponse);
  return {
    signal: controller.signal,
    detach: () => {
      request.off("aborted", abortRequest);
      response.off("close", abortDisconnectedResponse);
    },
  };
}
```

### Крок 08. Перевірити HTTP-поведінку Content Review

**Target:** `tests/content-review-app.test.ts` (новий файл Lesson 10).

Тести перевіряють input validation, результат старту та відновлення за thread_id.

```typescript
import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import type { DocumentAi } from "../src/services/document-ai.js";
import type { ReportWorkflowResult } from "../src/services/report-workflow.js";
import { createRecordedReport } from "../src/testing/scripted-report-model.js";
import { createApp } from "../src/app.js";
import {
  ContentReviewService,
  type ContentReviewWorkflow,
} from "../src/services/content-review-graph.js";
import { ScriptedDraftGenerator } from "../src/testing/scripted-draft-generator.js";

const documentAi: DocumentAi = {
  extract: async () => {
    throw new Error("Не використовується в цьому тесті.");
  },
  async *streamSummary() {
    return;
  },
};

const topic = "Нова колекція одягу";

async function startServer(options: {
  contentReview: ContentReviewWorkflow;
  runReportWorkflow?: (message: string) => Promise<ReportWorkflowResult>;
}): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = createApp({
    ai: documentAi,
    contentReview: options.contentReview,
    ...(options.runReportWorkflow === undefined
      ? {}
      : {
          reportWorkflow: {
            run: options.runReportWorkflow,
          },
        }),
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

async function postJson(baseUrl: string, path: string, body: unknown): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Lesson 10 OpenRouter app", () => {
  it("зберігає Report Workflow і додає LangGraph start/resume routes", async () => {
    const generator = new ScriptedDraftGenerator([
      "Нова колекція вже доступна.",
      "Нова колекція зі знижкою 15% уже доступна.",
    ]);
    const runReportWorkflow = vi.fn(async () => createRecordedReport("Попередній workflow"));
    const server = await startServer({
      contentReview: new ContentReviewService({ generator }),
      runReportWorkflow,
    });

    try {
      const previousResponse = await postJson(server.baseUrl, "/api/workflow/report", {
        message: "Попередній workflow",
      });
      const startResponse = await postJson(server.baseUrl, "/api/workflows/content-review", {
        topic,
        maxAttempts: 2,
        threadId: "http-review",
      });
      const decisionResponse = await postJson(
        server.baseUrl,
        "/api/workflows/content-review/http-review/decision",
        { shouldRetry: true },
      );

      expect(previousResponse.status).toBe(200);
      expect(startResponse.status).toBe(202);
      expect(decisionResponse.status).toBe(200);
      await expect(decisionResponse.json()).resolves.toMatchObject({
        status: "completed",
        state: {
          outcome: "approved",
          attempts: 2,
        },
      });
      expect(runReportWorkflow).toHaveBeenCalledOnce();
      expect(generator.calls).toHaveLength(2);
    } finally {
      await server.close();
    }
  });

  it("валідує start input до запуску графа", async () => {
    const start = vi.fn<ContentReviewService["start"]>();
    const service = {
      start,
      resume: vi.fn<ContentReviewService["resume"]>(),
    };
    const app = createApp({ ai: documentAi, contentReview: service });
    const server: Server = app.listen(0);
    await once(server, "listening");
    const address = server.address() as AddressInfo;

    try {
      const response = await postJson(
        `http://127.0.0.1:${address.port}`,
        "/api/workflows/content-review",
        { topic: "", maxAttempts: 0 },
      );

      expect(response.status).toBe(400);
      expect(start).not.toHaveBeenCalled();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("скасовує виконання графа після розриву HTTP-з'єднання", async () => {
    let receivedSignal: AbortSignal | undefined;
    let markStarted: () => void = () => undefined;
    let markAborted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const aborted = new Promise<void>((resolve) => {
      markAborted = resolve;
    });
    const start: ContentReviewWorkflow["start"] = async (_input, options) => {
      receivedSignal = options.signal;
      markStarted();

      return new Promise<never>((_resolve, reject) => {
        const signal = options.signal;

        if (signal === undefined) {
          reject(new Error("HTTP route не передав AbortSignal."));
          return;
        }

        const rejectOnAbort = (): void => {
          markAborted();
          const error = new Error("HTTP-запит скасовано.");
          error.name = "AbortError";
          reject(error);
        };

        if (signal.aborted) {
          rejectOnAbort();
          return;
        }

        signal.addEventListener("abort", rejectOnAbort, { once: true });
      });
    };
    const contentReview: ContentReviewWorkflow = {
      start,
      resume: async () => {
        throw new Error("Не використовується в цьому тесті.");
      },
    };
    const server = await startServer({ contentReview });
    const controller = new AbortController();

    try {
      const pendingResponse = fetch(`${server.baseUrl}/api/workflows/content-review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ topic, maxAttempts: 2, threadId: "http-abort" }),
        signal: controller.signal,
      });

      await started;
      controller.abort();

      await expect(pendingResponse).rejects.toMatchObject({ name: "AbortError" });
      await aborted;
      expect(receivedSignal?.aborted).toBe(true);
    } finally {
      await server.close();
    }
  });

  it("повертає 404 для невідомого thread_id", async () => {
    const server = await startServer({
      contentReview: new ContentReviewService({
        generator: new ScriptedDraftGenerator(["Не використовується."]),
      }),
    });

    try {
      const response = await postJson(
        server.baseUrl,
        "/api/workflows/content-review/missing/decision",
        { shouldRetry: false },
      );

      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "THREAD_NOT_FOUND" },
      });
    } finally {
      await server.close();
    }
  });
});
```

### Крок 09. Зібрати спільний runtime

**Target:** `src/runtime.ts` (інтеграційний файл, який зберігає успадковані API та підключає нову дельту).

Runtime підключає успадкований `OPENROUTER_MODEL` до Responses client нового Content Review graph service без додавання fallback. Налаштування вибору моделі для попередніх маршрутів залишаються незмінними.

```typescript
import OpenAI from "openai";
import { OpenAIResponsesModel } from "@openai/agents";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Environment } from "./config/env.js";
import { resolveModel } from "./config/models.js";
import { OpenRouterDocumentAi } from "./services/openrouter-document-ai.js";
import {
  ChatCompletionsToolCallingAgent,
  OpenAIChatCompletionsClient,
} from "./services/tool-calling-agent.js";
import { EducationalRateProvider } from "./tools/currency.js";
import type { Lesson04AppDependencies } from "./app.js";
import { connectFilesystemMcp } from "./mcp/filesystem-client.js";
import type { LocalMcpClient } from "./mcp/filesystem-client.js";
import {
  McpWebSearchAgent,
  OpenAIMcpChatCompletionsClient,
} from "./services/mcp-web-search-agent.js";
import type { Lesson05OpenRouterAppDependencies } from "./app.js";
import { JsonConversationHistoryStore } from "./memory/conversation-history.js";
import { JsonUserFactStore } from "./memory/user-facts.js";
import {
  ConversationManager,
  OpenRouterConversationChatClient,
} from "./services/conversation-manager.js";
import { loadAgentModelConfiguration, type AgentModelConfiguration } from "./config/agent-model.js";
import type { Lesson07OpenRouterAppDependencies } from "./app.js";
import {
  AgentLoop,
  type AgentTraceEvent,
  type OpenRouterModelTurnMetadata,
  OpenRouterResponsesAgentModel,
} from "./services/agent-loop.js";
import { CourseKnowledgeTool } from "./tools/course-knowledge.js";
import { preparedIndex, PreparedIndexQueryEmbedder } from "../data/prepared-index.js";
import { RagAssistant, Retriever } from "./services/rag-assistant.js";
import type { OpenRouterReportModelCallMetadata } from "./services/openrouter-report-workers.js";
import {
  OpenRouterResearchWorker,
  OpenRouterReviewerWorker,
  OpenRouterWriterWorker,
} from "./services/openrouter-report-workers.js";
import { ReportWorkflow } from "./services/report-workflow.js";
import { AgentsSdkReportService, type ReportAgentService } from "./services/agents-sdk-report.js";
import { DEFAULT_OPENROUTER_MODEL } from "./config/openrouter.js";
import type { Lesson10OpenRouterAppDependencies } from "./app.js";
import { ContentReviewService } from "./services/content-review-graph.js";
import { OpenRouterDraftGenerator } from "./services/openrouter-draft-generator.js";

export const REPORT_MODEL_SOURCE = "INHERITED_FROM_PREVIOUS_OPENROUTER" as const;

export interface Lesson09OpenRouterRuntime extends Omit<Lesson08OpenRouterRuntime, "dependencies"> {
  dependencies: Lesson07OpenRouterAppDependencies & { reportAgent: ReportAgentService };
  agentsModelConfiguration: {
    source: typeof REPORT_MODEL_SOURCE;
    model: string;
    reasoningEffort: Environment["OPENROUTER_REASONING_EFFORT"];
  };
}

export interface Lesson04Runtime {
  openai: OpenAI;
  dependencies: Lesson04AppDependencies;
  close(): Promise<void>;
}

export interface Lesson04RuntimeOptions {
  allowedDirectory?: string;
  createFilesystemMcpClient?: (sandboxPath: string) => Promise<LocalMcpClient>;
}

export interface Lesson05OpenRouterRuntime extends Lesson04Runtime {
  dependencies: Lesson05OpenRouterAppDependencies;
  conversationManager: ConversationManager;
}

export interface Lesson05OpenRouterRuntimeOptions extends Lesson04RuntimeOptions {
  userFactsPath?: string;
  conversationHistoryPath?: string;
  maxHistoryTurns?: number;
}

export interface Lesson07OpenRouterRuntime extends Lesson04Runtime {
  dependencies: Lesson07OpenRouterAppDependencies;
  agentModelConfiguration: AgentModelConfiguration;
}

export interface Lesson07OpenRouterRuntimeOptions extends Lesson05OpenRouterRuntimeOptions {
  trace?: (event: AgentTraceEvent) => void;
  onModelTurn?: (metadata: OpenRouterModelTurnMetadata) => void;
  agentModelConfiguration?: AgentModelConfiguration;
}

export interface Lesson08OpenRouterRuntime extends Omit<Lesson07OpenRouterRuntime, "dependencies"> {
  dependencies: Lesson07OpenRouterAppDependencies;
}

export interface Lesson08OpenRouterRuntimeOptions extends Lesson07OpenRouterRuntimeOptions {
  onReportModelCall?: (metadata: OpenRouterReportModelCallMetadata) => void;
}

export type Lesson07OpenRouterEnvironment = Environment;

export async function createLesson04Runtime(
  environment: Environment,
  options: Lesson04RuntimeOptions = {},
): Promise<Lesson04Runtime> {
  const openai = new OpenAI({
    apiKey: environment.OPENROUTER_API_KEY,
    baseURL: environment.OPENROUTER_BASE_URL,
    timeout: environment.OPENROUTER_TIMEOUT_MS,
    maxRetries: 0,
    defaultHeaders: {
      "HTTP-Referer": environment.OPENROUTER_HTTP_REFERER,
      "X-Title": environment.OPENROUTER_APP_TITLE,
    },
  });
  const mainModel = resolveModel("main", environment);
  const ai = new OpenRouterDocumentAi(openai, {
    fastModel: resolveModel("fast", environment),
    mainModel,
    maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
    reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
  });
  const currencyChatClient = new OpenAIChatCompletionsClient(openai, {
    modelName: mainModel,
    maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
    reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
  });
  const toolAgent = new ChatCompletionsToolCallingAgent(
    currencyChatClient,
    new EducationalRateProvider(),
  );
  const moduleDirectory = dirname(fileURLToPath(import.meta.url));
  const allowedDirectory = resolve(moduleDirectory, options.allowedDirectory ?? "../sandbox");
  const createMcpClient = options.createFilesystemMcpClient ?? connectFilesystemMcp;
  const mcpClient = await createMcpClient(allowedDirectory);

  try {
    const mcpChatClient = new OpenAIMcpChatCompletionsClient(openai, {
      modelName: mainModel,
      maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
      reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
    });
    const mcpAgent = new McpWebSearchAgent(mcpChatClient, mcpClient);
    let closed = false;

    return {
      openai,
      dependencies: {
        ai,
        toolAgent,
        mcpAgent,
      },
      close: async () => {
        if (closed) {
          return;
        }

        closed = true;
        await mcpClient.close();
      },
    };
  } catch {
    await mcpClient.close().catch(() => undefined);
    throw new Error("Не вдалося налаштувати локальний MCP runtime.");
  }
}

export async function createLesson05Runtime(
  environment: Environment,
  options: Lesson05OpenRouterRuntimeOptions = {},
): Promise<Lesson05OpenRouterRuntime> {
  const lesson04Runtime = await createLesson04Runtime(environment, {
    ...(options.allowedDirectory === undefined
      ? {}
      : { allowedDirectory: options.allowedDirectory }),
    ...(options.createFilesystemMcpClient === undefined
      ? {}
      : { createFilesystemMcpClient: options.createFilesystemMcpClient }),
  });

  try {
    const moduleDirectory = dirname(fileURLToPath(import.meta.url));
    const userFactsPath =
      options.userFactsPath ?? resolve(moduleDirectory, "../data", "user-memory.json");
    const conversationHistoryPath =
      options.conversationHistoryPath ??
      resolve(moduleDirectory, "../data", "conversation-history.json");
    const conversationClient = new OpenRouterConversationChatClient(
      lesson04Runtime.openai,
      {
        modelName: resolveModel("main", environment),
        maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
        reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
      },
      new JsonUserFactStore(userFactsPath),
    );
    const conversationManager = new ConversationManager(
      conversationClient,
      new JsonConversationHistoryStore(conversationHistoryPath),
      options.maxHistoryTurns === undefined ? {} : { maxHistoryTurns: options.maxHistoryTurns },
    );

    return {
      openai: lesson04Runtime.openai,
      dependencies: {
        ...lesson04Runtime.dependencies,
        conversationManager,
      },
      conversationManager,
      close: lesson04Runtime.close,
    };
  } catch (error: unknown) {
    await lesson04Runtime.close().catch(() => undefined);
    throw error;
  }
}

export async function createLesson07OpenRouterRuntime(
  environment: Lesson07OpenRouterEnvironment,
  options: Lesson07OpenRouterRuntimeOptions = {},
): Promise<Lesson07OpenRouterRuntime> {
  const {
    trace,
    onModelTurn,
    agentModelConfiguration = loadAgentModelConfiguration({
      OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
    }),
    ...memoryOptions
  } = options;
  const lesson05Runtime = await createLesson05Runtime(environment, memoryOptions);

  try {
    const retriever = new Retriever(preparedIndex, new PreparedIndexQueryEmbedder());
    const ragAssistant = new RagAssistant(retriever, lesson05Runtime.conversationManager);
    const knowledgeTool = new CourseKnowledgeTool(retriever);
    const modelClient = new OpenRouterResponsesAgentModel(
      lesson05Runtime.openai,
      {
        modelName: agentModelConfiguration.model,
        maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
        reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
        ...(onModelTurn === undefined ? {} : { onTurn: onModelTurn }),
      },
      [knowledgeTool.definition],
    );
    const agentLoop = new AgentLoop(
      modelClient,
      [knowledgeTool],
      trace === undefined ? {} : { trace },
    );

    return {
      openai: lesson05Runtime.openai,
      dependencies: {
        ...lesson05Runtime.dependencies,
        ragAssistant,
        agentLoop,
      },
      agentModelConfiguration,
      close: lesson05Runtime.close,
    };
  } catch (error) {
    await lesson05Runtime.close();
    throw error;
  }
}

export async function createLesson08OpenRouterRuntime(
  environment: Lesson07OpenRouterEnvironment,
  options: Lesson08OpenRouterRuntimeOptions = {},
): Promise<Lesson08OpenRouterRuntime> {
  const { onReportModelCall, ...lesson07Options } = options;
  const lesson07Runtime = await createLesson07OpenRouterRuntime(environment, lesson07Options);

  try {
    const workerOptions = {
      modelName: lesson07Runtime.agentModelConfiguration.model,
      maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
      reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
      ...(onReportModelCall === undefined ? {} : { onModelCall: onReportModelCall }),
    };
    const reportWorkflow = new ReportWorkflow(
      new OpenRouterResearchWorker(lesson07Runtime.openai, workerOptions),
      new OpenRouterWriterWorker(lesson07Runtime.openai, workerOptions),
      new OpenRouterReviewerWorker(lesson07Runtime.openai, workerOptions),
    );

    return {
      ...lesson07Runtime,
      dependencies: {
        ...lesson07Runtime.dependencies,
        reportWorkflow,
      },
    };
  } catch (error: unknown) {
    await lesson07Runtime.close().catch(() => undefined);
    throw error;
  }
}

export async function createLesson09OpenRouterRuntime(
  environment: Environment,
  options: Lesson08OpenRouterRuntimeOptions = {},
): Promise<Lesson09OpenRouterRuntime> {
  const lesson08Runtime = await createLesson08OpenRouterRuntime(environment, options);

  try {
    const modelName = lesson08Runtime.agentModelConfiguration.model;
    const model = new OpenAIResponsesModel(lesson08Runtime.openai, modelName);
    const reportWorkflow = lesson08Runtime.dependencies.reportWorkflow;
    if (reportWorkflow === undefined) {
      throw new Error("Lesson 08 Report Workflow dependency відсутня в runtime.");
    }

    const reportAgent = new AgentsSdkReportService({
      reportWorkflow,
      model,
      reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
      maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
    });

    return {
      ...lesson08Runtime,
      dependencies: {
        ...lesson08Runtime.dependencies,
        reportAgent,
      },
      agentsModelConfiguration: {
        source: REPORT_MODEL_SOURCE,
        model: modelName,
        reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
      },
    };
  } catch (error) {
    await lesson08Runtime.close();
    throw error;
  }
}

export interface Lesson10OpenRouterRuntime extends Omit<Lesson09OpenRouterRuntime, "dependencies"> {
  dependencies: Lesson10OpenRouterAppDependencies;
}

export type Lesson10OpenRouterRuntimeOptions = Lesson08OpenRouterRuntimeOptions;

export async function createLesson10OpenRouterRuntime(
  environment: Environment,
  options: Lesson10OpenRouterRuntimeOptions = {},
): Promise<Lesson10OpenRouterRuntime> {
  const inheritedRuntime = await createLesson09OpenRouterRuntime(environment, options);

  try {
    const model = environment.OPENROUTER_MODEL ?? DEFAULT_OPENROUTER_MODEL;
    const contentReview = new ContentReviewService({
      generator: new OpenRouterDraftGenerator(inheritedRuntime.openai, {
        modelName: model,
        maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
        reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
      }),
    });

    return {
      ...inheritedRuntime,
      dependencies: {
        ...inheritedRuntime.dependencies,
        contentReview,
      },
    };
  } catch (error) {
    await inheritedRuntime.close();
    throw error;
  }
}
```

### Крок 10. Перевірити model policy

**Target:** `tests/openrouter-content-review-model.test.ts` (новий файл Lesson 10).

Перевірки фіксують, що новий Content Review graph не додає окремих fast/main моделей чи fallback; конфігурація попередніх маршрутів збережена.

```typescript
import { describe, expect, it, vi } from "vitest";
import { loadEnvironment } from "../src/config/env.js";
import type { LocalMcpClient } from "../src/mcp/filesystem-client.js";
import { REPORT_MODEL_SOURCE, createLesson10OpenRouterRuntime } from "../src/runtime.js";

const environment = loadEnvironment({
  PORT: "3000",
  OPENROUTER_API_KEY: "synthetic-test-key",
  OPENROUTER_MODEL: "course/inherited-model",
});

function createMcpClient(close = vi.fn(async () => undefined)): LocalMcpClient {
  return {
    processId: 12345,
    listTools: async () => [],
    callTool: async () => ({ content: [] }),
    close,
  };
}

describe("Lesson 10 inherited OpenRouter model", () => {
  it("uses the inherited model and shared Responses client for the graph", async () => {
    const close = vi.fn(async () => undefined);
    const runtime = await createLesson10OpenRouterRuntime(environment, {
      createFilesystemMcpClient: async () => createMcpClient(close),
    });

    try {
      expect(REPORT_MODEL_SOURCE).toBe("INHERITED_FROM_PREVIOUS_OPENROUTER");
      expect(runtime.agentsModelConfiguration.model).toBe("course/inherited-model");
      expect(runtime.openai.maxRetries).toBe(0);
      expect(runtime.dependencies.contentReview).toBeDefined();
    } finally {
      await runtime.close();
    }

    expect(close).toHaveBeenCalledOnce();
  });
});
```

### Крок 11. Підключити HTTP server і кероване завершення

**Target:** `src/server.ts` (інтеграційний файл, який зберігає успадковані API та підключає нову дельту).

Server завантажує environment з кореня, підключає app та закриває процесні ресурси.

```typescript
import { createServer, type Server } from "node:http";
import { pathToFileURL } from "node:url";
import { createApp } from "./app.js";
import { loadEnvironment, loadRepositoryEnvFile } from "./config/env.js";
import type { Environment } from "./config/env.js";
import { createLesson04Runtime } from "./runtime.js";
import { createLesson05Runtime } from "./runtime.js";
import {
  createLesson07OpenRouterRuntime,
  createLesson08OpenRouterRuntime,
  createLesson09OpenRouterRuntime,
  createLesson10OpenRouterRuntime,
  type Lesson04Runtime,
  type Lesson05OpenRouterRuntime,
  type Lesson07OpenRouterEnvironment,
  type Lesson07OpenRouterRuntime,
  type Lesson07OpenRouterRuntimeOptions,
  type Lesson08OpenRouterRuntime,
  type Lesson08OpenRouterRuntimeOptions,
  type Lesson09OpenRouterRuntime,
  type Lesson10OpenRouterRuntime,
} from "./runtime.js";
import { loadAgentModelConfiguration } from "./config/agent-model.js";
import { preparedIndex, PreparedIndexQueryEmbedder } from "../data/prepared-index.js";
import { RagAssistant, Retriever } from "./services/rag-assistant.js";

export interface Lesson04ServerHandle {
  server: Server;
  close(): Promise<void>;
}

export type Lesson05ServerHandle = Lesson04ServerHandle;
export type Lesson07ServerHandle = Lesson04ServerHandle;
export type Lesson08ServerHandle = Lesson04ServerHandle;
export type Lesson09ServerHandle = Lesson04ServerHandle;
export type Lesson10ServerHandle = Lesson04ServerHandle;

type RuntimeFactory = (environment: Environment) => Promise<Lesson04Runtime>;

export async function startLesson04Server(
  environment: Environment,
  createRuntime: RuntimeFactory = createLesson04Runtime,
): Promise<Lesson04ServerHandle> {
  const runtime = await createRuntime(environment);
  const server = createServer(createApp(runtime.dependencies));
  let startupErrorHandler: ((error: Error) => void) | undefined;

  try {
    const listening = new Promise<void>((resolve, reject) => {
      startupErrorHandler = reject;
      server.once("listening", resolve);
      server.once("error", startupErrorHandler);
    });

    server.listen(environment.PORT);
    await listening;
  } catch (error: unknown) {
    if (startupErrorHandler) {
      server.off("error", startupErrorHandler);
    }

    await closeHttpServer(server).catch(() => undefined);
    await runtime.close().catch(() => undefined);
    const errorCode =
      typeof error === "object" && error !== null && "code" in error
        ? String(error.code)
        : undefined;

    if (errorCode === "EADDRINUSE") {
      throw new Error(`Порт ${environment.PORT} уже зайнятий іншим процесом.`);
    }

    throw new Error("Не вдалося запустити HTTP сервер.");
  }

  if (startupErrorHandler) {
    server.off("error", startupErrorHandler);
  }

  let closePromise: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closePromise ??= (async () => {
      const failures: unknown[] = [];

      try {
        await closeHttpServer(server);
      } catch (error: unknown) {
        failures.push(error);
      }

      try {
        await runtime.close();
      } catch (error: unknown) {
        failures.push(error);
      }

      if (failures.length > 0) {
        throw new Error("Не вдалося коректно закрити Lesson 04 runtime.");
      }
    })();

    return closePromise;
  };

  server.on("error", (error: unknown) => {
    console.error("Помилка HTTP сервера.", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    process.exitCode = 1;
    void close().catch(() => {
      process.exitCode = 1;
    });
  });

  return { server, close };
}

export function startLesson05Server(
  environment: Environment,
  createRuntime: (
    environment: Environment,
  ) => Promise<Lesson05OpenRouterRuntime> = createLesson05Runtime,
): Promise<Lesson05ServerHandle> {
  return startLesson04Server(environment, createRuntime);
}

export function startLesson06Server(
  environment: Environment,
  createRuntime: (
    environment: Environment,
  ) => Promise<Lesson05OpenRouterRuntime> = createLesson05Runtime,
): Promise<Lesson05ServerHandle> {
  return startLesson04Server(environment, async (runtimeEnvironment): Promise<Lesson04Runtime> => {
    const runtime = await createRuntime(runtimeEnvironment);
    const ragAssistant = new RagAssistant(
      new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()),
      runtime.conversationManager,
    );
    const lesson06Runtime = {
      ...runtime,
      dependencies: {
        ...runtime.dependencies,
        ragAssistant,
      },
    };

    return lesson06Runtime as Lesson04Runtime;
  });
}

type Lesson07RuntimeFactory = (
  environment: Lesson07OpenRouterEnvironment,
  options?: Lesson07OpenRouterRuntimeOptions,
) => Promise<Lesson07OpenRouterRuntime>;

export function startLesson07Server(
  environment: Lesson07OpenRouterEnvironment,
  createRuntime: Lesson07RuntimeFactory = createLesson07OpenRouterRuntime,
  options: Lesson07OpenRouterRuntimeOptions = {},
): Promise<Lesson07ServerHandle> {
  const agentModelConfiguration =
    options.agentModelConfiguration ??
    loadAgentModelConfiguration({
      OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
    });

  return startLesson04Server(environment, (runtimeEnvironment) =>
    createRuntime(runtimeEnvironment, {
      ...options,
      agentModelConfiguration,
    }),
  );
}

type Lesson08RuntimeFactory = (
  environment: Lesson07OpenRouterEnvironment,
  options?: Lesson08OpenRouterRuntimeOptions,
) => Promise<Lesson08OpenRouterRuntime>;

export function startLesson08Server(
  environment: Lesson07OpenRouterEnvironment,
  createRuntime: Lesson08RuntimeFactory = createLesson08OpenRouterRuntime,
  options: Lesson08OpenRouterRuntimeOptions = {},
): Promise<Lesson08ServerHandle> {
  const agentModelConfiguration =
    options.agentModelConfiguration ??
    loadAgentModelConfiguration({
      OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
    });

  return startLesson04Server(environment, (runtimeEnvironment) =>
    createRuntime(runtimeEnvironment, {
      ...options,
      agentModelConfiguration,
    }),
  );
}

type Lesson09RuntimeFactory = (
  environment: Lesson07OpenRouterEnvironment,
  options?: Lesson08OpenRouterRuntimeOptions,
) => Promise<Lesson09OpenRouterRuntime>;

export function startLesson09Server(
  environment: Lesson07OpenRouterEnvironment,
  createRuntime: Lesson09RuntimeFactory = createLesson09OpenRouterRuntime,
  options: Lesson08OpenRouterRuntimeOptions = {},
): Promise<Lesson09ServerHandle> {
  const agentModelConfiguration =
    options.agentModelConfiguration ??
    loadAgentModelConfiguration({
      OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
    });

  return startLesson04Server(environment, (runtimeEnvironment) =>
    createRuntime(runtimeEnvironment, {
      ...options,
      agentModelConfiguration,
    }),
  );
}

type Lesson10RuntimeFactory = (
  environment: Lesson07OpenRouterEnvironment,
  options?: Lesson08OpenRouterRuntimeOptions,
) => Promise<Lesson10OpenRouterRuntime>;

export function startLesson10Server(
  environment: Lesson07OpenRouterEnvironment,
  createRuntime: Lesson10RuntimeFactory = createLesson10OpenRouterRuntime,
  options: Lesson08OpenRouterRuntimeOptions = {},
): Promise<Lesson10ServerHandle> {
  const agentModelConfiguration =
    options.agentModelConfiguration ??
    loadAgentModelConfiguration({
      OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
    });

  return startLesson04Server(environment, (runtimeEnvironment) =>
    createRuntime(runtimeEnvironment, {
      ...options,
      agentModelConfiguration,
    }),
  );
}

async function closeHttpServer(server: Server): Promise<void> {
  if (!server.listening) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
    server.closeAllConnections();
  });
}

async function main(): Promise<void> {
  loadRepositoryEnvFile();
  const environment = loadEnvironment(process.env);
  const handle = await startLesson10Server(environment, createLesson10OpenRouterRuntime, {
    agentModelConfiguration: loadAgentModelConfiguration(process.env),
    trace: (event) => {
      console.log(JSON.stringify(event));
    },
  });

  console.log(
    `Report Workflow, Document, Tool, MCP, Memory, RAG, Agent Loop, Agents SDK і LangGraph (OpenRouter) API працює на http://localhost:${environment.PORT}`,
  );

  const shutdown = (): void => {
    void handle.close().catch((error: unknown) => {
      console.error("Не вдалося коректно закрити Lesson 08 runtime.", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      process.exitCode = 1;
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

function isDirectExecution(): boolean {
  const entrypoint = process.argv[1];
  if (entrypoint === undefined) return false;
  const expectedUrl = pathToFileURL(entrypoint).href;
  const moduleUrl = new URL(import.meta.url);
  moduleUrl.search = "";
  moduleUrl.hash = "";

  return process.platform === "win32"
    ? moduleUrl.href.toLocaleLowerCase("en-US") === expectedUrl.toLocaleLowerCase("en-US")
    : moduleUrl.href === expectedUrl;
}

if (isDirectExecution()) {
  void main().catch((error: unknown) => {
    console.error("Не вдалося запустити сервер.", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    process.exitCode = 1;
  });
}
```

### Крок 12. Підготувати приклади для offline eval

**Target:** `evals/content-review-dataset.ts` (новий файл Lesson 10).

Dataset описує детерміновані сценарії, які оцінюються без реальних запитів до провайдера.

```typescript
export interface RecordedDraft {
  text: string;
}

export interface ContentReviewEvalCase {
  id: string;
  description: string;
  topic: string;
  maxAttempts: number;
  drafts: readonly RecordedDraft[];
  decision?: boolean;
  expected: {
    initialStatus: "completed" | "approval_required";
    finalOutcome: "approved" | "rejected" | "retry_limit_reached";
    finalAttempts: number;
    finalHasDiscount: boolean;
    finalDraftIncludes?: string;
    finalDraftExcludes?: readonly string[];
    generatorCalls: number;
    trace: readonly string[];
    checkpointState?: {
      outcome: "awaiting_approval";
      attempts: number;
    };
  };
}

export const contentReviewEvalCases: readonly ContentReviewEvalCase[] = [
  {
    id: "normal-approval",
    description: "Текст із ключовим словом схвалюється після першої генерації.",
    topic: "Нова колекція",
    maxAttempts: 2,
    drafts: [
      {
        text: "Нова колекція зі знижкою 15% уже доступна.",
      },
    ],
    expected: {
      initialStatus: "completed",
      finalOutcome: "approved",
      finalAttempts: 1,
      finalHasDiscount: true,
      finalDraftIncludes: "зниж",
      generatorCalls: 1,
      trace: ["generator", "reviewer", "END"],
    },
  },
  {
    id: "retry-approval",
    description: "Відсутня згадка зупиняє граф, а approve retry запускає другу чернетку.",
    topic: "Весняна пропозиція",
    maxAttempts: 2,
    drafts: [
      {
        text: "Весняна пропозиція вже доступна.",
      },
      {
        text: "Весняна пропозиція зі знижкою 20% уже доступна.",
      },
    ],
    decision: true,
    expected: {
      initialStatus: "approval_required",
      finalOutcome: "approved",
      finalAttempts: 2,
      finalHasDiscount: true,
      finalDraftIncludes: "зниж",
      generatorCalls: 2,
      trace: [
        "generator",
        "reviewer",
        "humanApproval",
        "humanApproval",
        "generator",
        "reviewer",
        "END",
      ],
    },
  },
  {
    id: "human-rejection",
    description: "Відмова людини завершує потік без повторного generator call.",
    topic: "Літня пропозиція",
    maxAttempts: 2,
    drafts: [
      {
        text: "Літня пропозиція вже доступна.",
      },
    ],
    decision: false,
    expected: {
      initialStatus: "approval_required",
      finalOutcome: "rejected",
      finalAttempts: 1,
      finalHasDiscount: false,
      finalDraftExcludes: ["знижка", "discount"],
      generatorCalls: 1,
      trace: ["generator", "reviewer", "humanApproval", "humanApproval", "END"],
    },
  },
  {
    id: "retry-limit",
    description: "Друга невдала спроба завершує граф через maxAttempts.",
    topic: "Осіння пропозиція",
    maxAttempts: 2,
    drafts: [
      {
        text: "Осіння пропозиція вже доступна.",
      },
      {
        text: "Осіння пропозиція також без ключового слова.",
      },
    ],
    decision: true,
    expected: {
      initialStatus: "approval_required",
      finalOutcome: "retry_limit_reached",
      finalAttempts: 2,
      finalHasDiscount: false,
      finalDraftExcludes: ["знижка", "discount"],
      generatorCalls: 2,
      trace: [
        "generator",
        "reviewer",
        "humanApproval",
        "humanApproval",
        "generator",
        "reviewer",
        "END",
      ],
    },
  },
  {
    id: "checkpoint-resume",
    description: "Checkpoint зберігає awaiting_approval state до resume з тим самим thread_id.",
    topic: "Ексклюзивна пропозиція",
    maxAttempts: 2,
    drafts: [
      {
        text: "Ексклюзивна пропозиція вже доступна.",
      },
      {
        text: "Ексклюзивна пропозиція зі знижкою 10% уже доступна.",
      },
    ],
    decision: true,
    expected: {
      initialStatus: "approval_required",
      finalOutcome: "approved",
      finalAttempts: 2,
      finalHasDiscount: true,
      finalDraftIncludes: "зниж",
      generatorCalls: 2,
      trace: [
        "generator",
        "reviewer",
        "humanApproval",
        "humanApproval",
        "generator",
        "reviewer",
        "END",
      ],
      checkpointState: {
        outcome: "awaiting_approval",
        attempts: 1,
      },
    },
  },
];
```

### Крок 13. Оцінити результати графа

**Target:** `evals/evaluate-content-review.ts` (новий файл Lesson 10).

Evaluator порівнює стан і поведінку з очікуваними результатами сценарію.

```typescript
import { Command, INTERRUPT, MemorySaver, type BaseCheckpointSaver } from "@langchain/langgraph";
import {
  createContentReviewGraph,
  type DraftGenerator,
  type DraftGeneratorInput,
} from "../src/services/content-review-graph.js";
import { contentReviewEvalCases, type ContentReviewEvalCase } from "./content-review-dataset.js";

const EVAL_RECURSION_LIMIT = 12;

interface GraphConfig {
  configurable: { thread_id: string };
  recursionLimit: number;
}

interface GraphSnapshot {
  values?: unknown;
  next?: readonly string[];
}

interface EvalGraph {
  stream(
    input: unknown,
    options: GraphConfig & { streamMode: "updates" },
  ): Promise<AsyncIterable<unknown>>;
  getState(config: GraphConfig): Promise<GraphSnapshot>;
}

export type ContentReviewGraphFactory = (
  generator: DraftGenerator,
  checkpointer?: BaseCheckpointSaver,
) => EvalGraph;

export interface EvalGeneratorCall {
  topic: string;
  feedback: string;
  attempt: number;
}

export interface EvalMetrics {
  durationMs: number;
  modelCallCount: number;
  actualApiCallCount: 0;
  tokenUsage: {
    inputTokens: 0;
    outputTokens: 0;
    totalTokens: 0;
    availability: "unavailable";
  };
  estimatedCostUsd: null;
  measurementSource: "scripted offline replay; provider usage unavailable";
}

export type EvalStepStatus = "approval_required" | "completed" | "failed";
export type EvalState = Record<string, unknown>;

export interface ContentReviewEvalObservation {
  id: string;
  initialStatus: EvalStepStatus;
  finalStatus: EvalStepStatus;
  initialState: EvalState;
  finalState: EvalState;
  initialInterrupt?: unknown;
  checkpointState?: EvalState;
  trace: string[];
  generatorCalls: EvalGeneratorCall[];
  metrics: EvalMetrics;
  error?: string;
}

export interface ContentReviewEvalResult {
  id: string;
  passed: boolean;
  failures: string[];
  observation: ContentReviewEvalObservation;
}

class ScriptedDraftGenerator implements DraftGenerator {
  public readonly calls: EvalGeneratorCall[] = [];
  private nextDraftIndex = 0;

  public constructor(private readonly drafts: ContentReviewEvalCase["drafts"]) {}

  public async generate(input: DraftGeneratorInput, _signal?: AbortSignal): Promise<string> {
    const draft = this.drafts[this.nextDraftIndex];

    if (draft === undefined) {
      throw new Error("Scripted eval generator не має наступної чернетки.");
    }

    this.calls.push({ ...input });
    this.nextDraftIndex += 1;
    return draft.text;
  }
}

const defaultGraphFactory: ContentReviewGraphFactory = (generator, checkpointer) =>
  createContentReviewGraph(
    checkpointer === undefined ? { generator } : { generator, checkpointer },
  ) as unknown as EvalGraph;

export async function evaluateContentReviewCases(
  evalCases: readonly ContentReviewEvalCase[] = contentReviewEvalCases,
  createGraph: ContentReviewGraphFactory = defaultGraphFactory,
): Promise<ContentReviewEvalResult[]> {
  const results: ContentReviewEvalResult[] = [];

  for (const evalCase of evalCases) {
    results.push(await evaluateCase(evalCase, createGraph));
  }

  return results;
}

export function scoreContentReviewCase(
  evalCase: ContentReviewEvalCase,
  observation: ContentReviewEvalObservation,
): { passed: boolean; failures: string[] } {
  const failures: string[] = [];

  if (observation.error !== undefined) {
    failures.push(`Виконання графа завершилося помилкою: ${observation.error}.`);
    return { passed: false, failures };
  }

  if (observation.initialStatus !== evalCase.expected.initialStatus) {
    failures.push(
      `Початковий статус: очікувався ${evalCase.expected.initialStatus}, отримано ${observation.initialStatus}.`,
    );
  }

  if (observation.finalStatus !== "completed") {
    failures.push(`Фінальний статус має бути completed, отримано ${observation.finalStatus}.`);
  }

  assertState(observation.finalState, evalCase, failures);

  if (!sameSequence(observation.trace, evalCase.expected.trace)) {
    failures.push(
      `Trace не відповідає очікуваному маршруту: ${observation.trace.join(" -> ") || "порожній"}.`,
    );
  }

  if (observation.generatorCalls.length !== evalCase.expected.generatorCalls) {
    failures.push(
      `Generator calls: очікувалося ${evalCase.expected.generatorCalls}, отримано ${observation.generatorCalls.length}.`,
    );
  }

  const attempts = observation.generatorCalls.map((call) => call.attempt);
  const expectedAttempts = Array.from(
    { length: evalCase.expected.generatorCalls },
    (_value, index) => index + 1,
  );

  if (!sameSequence(attempts, expectedAttempts)) {
    failures.push(`Generator attempts неочікувані: ${attempts.join(", ") || "порожні"}.`);
  }

  if (evalCase.expected.generatorCalls > 1) {
    const retryFeedback = observation.generatorCalls[1]?.feedback ?? "";
    if (!retryFeedback.includes("окреме слово")) {
      failures.push("Повторний generator не отримав feedback reviewer.");
    }
  }

  if (evalCase.expected.initialStatus === "approval_required") {
    const pendingInterrupt = asRecord(observation.initialInterrupt);

    if (pendingInterrupt?.kind !== "retry_draft") {
      failures.push("Approval interruption не містить kind=retry_draft.");
    }
  }

  const expectedCheckpoint = evalCase.expected.checkpointState;

  if (expectedCheckpoint !== undefined) {
    const checkpoint = observation.checkpointState;

    if (
      checkpoint === undefined ||
      checkpoint.outcome !== expectedCheckpoint.outcome ||
      checkpoint.attempts !== expectedCheckpoint.attempts
    ) {
      failures.push("Checkpoint state не зберіг очікуваний awaiting_approval/attempts.");
    }
  }

  if (
    observation.metrics.durationMs < 0 ||
    observation.metrics.modelCallCount !== observation.generatorCalls.length ||
    observation.metrics.actualApiCallCount !== 0 ||
    observation.metrics.tokenUsage.inputTokens !== 0 ||
    observation.metrics.tokenUsage.outputTokens !== 0 ||
    observation.metrics.tokenUsage.totalTokens !== 0 ||
    observation.metrics.tokenUsage.availability !== "unavailable" ||
    observation.metrics.estimatedCostUsd !== null
  ) {
    failures.push("Offline metrics мають чесно вказувати відсутність provider usage/cost.");
  }

  return { passed: failures.length === 0, failures };
}

async function evaluateCase(
  evalCase: ContentReviewEvalCase,
  createGraph: ContentReviewGraphFactory,
): Promise<ContentReviewEvalResult> {
  const startedAt = performance.now();
  const generator = new ScriptedDraftGenerator(evalCase.drafts);
  const checkpointer =
    evalCase.expected.checkpointState === undefined ? undefined : new MemorySaver();
  const threadId = `eval-${evalCase.id}`;
  const config: GraphConfig = {
    configurable: { thread_id: threadId },
    recursionLimit: EVAL_RECURSION_LIMIT,
  };
  let initial: EvalStepObservation = failedStep("Не вдалося запустити graph.");
  let final = initial;
  let checkpointState: EvalState | undefined;
  let resumedGenerator: ScriptedDraftGenerator | undefined;

  try {
    const graph = createGraph(generator, checkpointer);
    initial = await invokeStep(
      graph,
      { topic: evalCase.topic, maxAttempts: evalCase.maxAttempts },
      config,
    );
    final = initial;

    if (initial.status === "approval_required" && evalCase.decision !== undefined) {
      if (evalCase.expected.checkpointState !== undefined) {
        checkpointState = initial.state;
        resumedGenerator = new ScriptedDraftGenerator(
          evalCase.drafts.slice(generator.calls.length),
        );
        const restoredGraph = createGraph(resumedGenerator, checkpointer);
        final = await invokeStep(
          restoredGraph,
          new Command({ resume: { shouldRetry: evalCase.decision } }),
          config,
        );
      } else {
        final = await invokeStep(
          graph,
          new Command({ resume: { shouldRetry: evalCase.decision } }),
          config,
        );
      }
    }
  } catch (error: unknown) {
    initial = failedStep(errorMessage(error));
    final = initial;
  }

  const observation: ContentReviewEvalObservation = {
    id: evalCase.id,
    initialStatus: initial.status,
    finalStatus: final.status,
    initialState: initial.state,
    finalState: final.state,
    ...(initial.interrupt === undefined ? {} : { initialInterrupt: initial.interrupt }),
    ...(checkpointState === undefined ? {} : { checkpointState }),
    trace: [...initial.trace, ...(final === initial ? [] : final.trace)],
    generatorCalls: [...generator.calls, ...(resumedGenerator?.calls ?? [])],
    metrics: {
      durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
      modelCallCount: generator.calls.length + (resumedGenerator?.calls.length ?? 0),
      actualApiCallCount: 0,
      tokenUsage: {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        availability: "unavailable",
      },
      estimatedCostUsd: null,
      measurementSource: "scripted offline replay; provider usage unavailable",
    },
    ...((initial.error ?? final.error) ? { error: initial.error ?? final.error } : {}),
  };
  const score = scoreContentReviewCase(evalCase, observation);

  return {
    id: evalCase.id,
    passed: score.passed,
    failures: score.failures,
    observation,
  };
}

interface EvalStepObservation {
  status: EvalStepStatus;
  state: EvalState;
  trace: string[];
  interrupt?: unknown;
  error?: string;
}

async function invokeStep(
  graph: EvalGraph,
  input: unknown,
  config: GraphConfig,
): Promise<EvalStepObservation> {
  try {
    const stream = await graph.stream(input, { ...config, streamMode: "updates" });
    const events: unknown[] = [];

    for await (const event of stream) {
      events.push(event);
    }

    const snapshot = await graph.getState(config);
    const state = asRecord(snapshot.values) ?? {};
    const interrupt = events.map(readInterrupt).find((value) => value !== undefined);
    const interrupted = interrupt !== undefined;
    const status: EvalStepStatus = interrupted ? "approval_required" : "completed";
    const trace = events.flatMap(eventTrace).filter((name) => name !== "__interrupt__");

    if (!interrupted) {
      trace.push("END");
    }

    return {
      status,
      state,
      trace,
      ...(interrupt === undefined ? {} : { interrupt }),
    };
  } catch (error: unknown) {
    return failedStep(errorMessage(error));
  }
}

function failedStep(error: string): EvalStepObservation {
  return { status: "failed", state: {}, trace: [], error };
}

function readInterrupt(value: unknown): unknown {
  const record = asRecord(value);
  const interrupts = record?.[INTERRUPT];

  if (!Array.isArray(interrupts)) {
    return undefined;
  }

  const first = asRecord(interrupts[0]);
  return first?.value;
}

function eventTrace(value: unknown): string[] {
  const record = asRecord(value);

  if (record === undefined) {
    return [];
  }

  return Object.keys(record).map((key) => (key === INTERRUPT ? "humanApproval" : key));
}

function assertState(state: EvalState, evalCase: ContentReviewEvalCase, failures: string[]): void {
  if (state.topic !== evalCase.topic) {
    failures.push("Фінальний state втратив topic.");
  }

  if (state.outcome !== evalCase.expected.finalOutcome) {
    failures.push(
      `Фінальний outcome: очікувався ${evalCase.expected.finalOutcome}, отримано ${String(state.outcome)}.`,
    );
  }

  if (state.attempts !== evalCase.expected.finalAttempts) {
    failures.push(
      `Фінальні attempts: очікувалося ${evalCase.expected.finalAttempts}, отримано ${String(state.attempts)}.`,
    );
  }

  if (state.hasDiscount !== evalCase.expected.finalHasDiscount) {
    failures.push("Фінальний hasDiscount не відповідає очікуванню.");
  }

  const finalDraft = typeof state.draft === "string" ? state.draft.toLocaleLowerCase("uk-UA") : "";
  const requiredDraftFragment = evalCase.expected.finalDraftIncludes?.toLocaleLowerCase("uk-UA");

  if (requiredDraftFragment !== undefined && !finalDraft.includes(requiredDraftFragment)) {
    failures.push("Фінальна чернетка не містить очікуваний незалежний маркер якості.");
  }

  for (const forbiddenFragment of evalCase.expected.finalDraftExcludes ?? []) {
    if (finalDraft.includes(forbiddenFragment.toLocaleLowerCase("uk-UA"))) {
      failures.push(`Фінальна чернетка містить заборонений фрагмент ${forbiddenFragment}.`);
    }
  }
}

function asRecord(value: unknown): EvalState | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as EvalState)
    : undefined;
}

function sameSequence<T>(actual: readonly T[], expected: readonly T[]): boolean {
  return (
    actual.length === expected.length && actual.every((value, index) => value === expected[index])
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "невідома помилка";
}
```

### Крок 14. Перевірити offline eval контракт

**Target:** `tests/content-review-evals.test.ts` (новий файл Lesson 10).

Тести підтверджують повноту сценаріїв і відсутність прихованих provider calls.

```typescript
import { describe, expect, it } from "vitest";
import {
  evaluateContentReviewCases,
  scoreContentReviewCase,
  type ContentReviewEvalObservation,
} from "../evals/evaluate-content-review.js";
import { contentReviewEvalCases } from "../evals/content-review-dataset.js";

const normalCase = contentReviewEvalCases.find((evalCase) => evalCase.id === "normal-approval");

const selectedNormalCase = normalCase ?? missingNormalCase();

describe("Lesson 10 Content Review evaluator", () => {
  it.each([
    [
      "outcome",
      (observation: ContentReviewEvalObservation) => {
        observation.finalState.outcome = "rejected";
      },
    ],
    [
      "attempts",
      (observation: ContentReviewEvalObservation) => {
        observation.finalState.attempts = 7;
      },
    ],
    [
      "trace",
      (observation: ContentReviewEvalObservation) => {
        observation.trace = ["generator", "END"];
      },
    ],
    [
      "draft",
      (observation: ContentReviewEvalObservation) => {
        observation.finalState.draft = "Порожній критерій.";
      },
    ],
  ])("відхиляє пошкоджений результат за %s", (_field, corrupt) => {
    const observation = createValidObservation();
    corrupt(observation);

    const score = scoreContentReviewCase(selectedNormalCase, observation);

    expect(score.passed).toBe(false);
    expect(score.failures.length).toBeGreaterThan(0);
  });

  it("відхиляє помилку фактичного graph execution", async () => {
    const [result] = await evaluateContentReviewCases([selectedNormalCase], () => {
      throw new Error("simulated graph failure");
    });

    expect(result?.passed).toBe(false);
    expect(result?.failures[0]).toContain("simulated graph failure");
  });
});

function createValidObservation(): ContentReviewEvalObservation {
  return {
    id: selectedNormalCase.id,
    initialStatus: "completed",
    finalStatus: "completed",
    initialState: {
      topic: selectedNormalCase.topic,
      draft: "Нова колекція зі знижкою 15% уже доступна.",
      hasDiscount: true,
      attempts: 1,
      outcome: "approved",
    },
    finalState: {
      topic: selectedNormalCase.topic,
      draft: "Нова колекція зі знижкою 15% уже доступна.",
      hasDiscount: true,
      attempts: 1,
      outcome: "approved",
    },
    trace: ["generator", "reviewer", "END"],
    generatorCalls: [{ topic: selectedNormalCase.topic, feedback: "", attempt: 1 }],
    metrics: {
      durationMs: 1,
      modelCallCount: 1,
      actualApiCallCount: 0,
      tokenUsage: {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        availability: "unavailable",
      },
      estimatedCostUsd: null,
      measurementSource: "scripted offline replay; provider usage unavailable",
    },
  };
}

function missingNormalCase(): never {
  throw new Error("Тестовий dataset не містить normal-approval.");
}
```

### Крок 15. Запустити offline eval

**Target:** `evals/run-content-review.ts` (новий файл Lesson 10).

Runner проходить записаний набір і виводить фактичну кількість успішних та невдалих сценаріїв.

```typescript
import { evaluateContentReviewCases } from "./evaluate-content-review.js";

const results = await evaluateContentReviewCases();
const passed = results.filter((result) => result.passed).length;
const totalDurationMs = results.reduce(
  (sum, result) => sum + result.observation.metrics.durationMs,
  0,
);
const totalModelCalls = results.reduce(
  (sum, result) => sum + result.observation.metrics.modelCallCount,
  0,
);

for (const result of results) {
  const observation = result.observation;
  console.log(
    `${result.passed ? "PASS" : "FAIL"} ${result.id} – ` +
      `trace=${observation.trace.join(" -> ") || "none"}, ` +
      `modelCalls=${observation.metrics.modelCallCount}, ` +
      `durationMs=${observation.metrics.durationMs}, ` +
      "actualApiCalls=0, tokens=unavailable, cost=unavailable",
  );

  for (const failure of result.failures) {
    console.log(`  ${failure}`);
  }
}

console.log(`Result: ${passed}/${results.length}`);
console.log(`Measured local duration: ${totalDurationMs}ms`);
console.log(`Scripted generation calls: ${totalModelCalls}`);
console.log("Actual provider calls: 0");
console.log("Token usage: unavailable in scripted offline replay");
console.log("Estimated cost: unavailable in scripted offline replay");

if (results.length === 0 || passed !== results.length) {
  process.exitCode = 1;
}
```

### Крок 16. Перевірити live application сценарій

**Target:** `evals/live-content-review-application.ts` (новий файл Lesson 10).

Перевірки допоміжної live application логіки позначаються окремо від offline доказів.

```typescript
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Express } from "express";
import type OpenAI from "openai";
import type { Environment } from "../src/config/env.js";
import { DEFAULT_OPENROUTER_MODEL } from "../src/config/openrouter.js";
import { createApp as defaultCreateApp } from "../src/app.js";
import type { Lesson10OpenRouterRuntime } from "../src/runtime.js";
import {
  containsRequiredDiscount,
  type ContentReviewStateValue,
} from "../src/services/content-review-graph.js";

export const LIVE_CANONICAL_TOPIC =
  "L10_CTX_PROOF: нова колекція одягу зі знижкою для короткого рекламного тексту";
export const LIVE_SAFE_CONTEXT_MARKER = "L10_CTX_PROOF";
export const LIVE_MAX_ATTEMPTS = 2;
export const LIVE_HTTP_TIMEOUT_MS = 30_000;

export interface LiveModelUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
}

export interface LiveModelCallRecord {
  requestedModel: string;
  resolvedModel: string | null;
  usage: LiveModelUsage | null;
  latencyMs: number;
  costUsd: number | null;
  error: string | null;
}

export interface LiveCheck {
  id: string;
  passed: boolean;
  details: string;
}

export interface LiveEvaluationResult {
  passed: boolean;
  provider: "OpenRouter";
  outputOrigin: "live-provider-response" | "none";
  output: string;
  model: {
    requested: string | null;
    resolved: string[];
    reasoningEffort: string;
  };
  summary: {
    initialHttpStatus: number | null;
    finalHttpStatus: number | null;
    workflowStatus: string | null;
    outcome: string | null;
    attempts: number | null;
    hasDiscount: boolean | null;
    topicRelated: boolean;
    modelCallCount: number;
    usage: LiveModelUsage | null;
    latencyMs: number;
    costUsd: number | null;
  };
  modelCalls: LiveModelCallRecord[];
  checks: LiveCheck[];
  error: string | null;
}

export interface LiveHttpResponse {
  status: number;
  json(): Promise<unknown>;
}

export type LiveHttpRequest = (url: string, init?: RequestInit) => Promise<LiveHttpResponse>;

export interface OwnedLiveServer {
  baseUrl: string;
  close(): Promise<void>;
}

export type LiveRuntime = Pick<Lesson10OpenRouterRuntime, "openai" | "dependencies" | "close">;

export interface LiveApplicationEvalOptions {
  environment: Environment;
  runtime: LiveRuntime;
  appFactory?: (dependencies: LiveRuntime["dependencies"]) => Express;
  serverFactory?: (app: Express) => Promise<OwnedLiveServer>;
  request?: LiveHttpRequest;
  now?: () => number;
  topic?: string;
  approvalDecision?: boolean;
}

export interface LiveScenarioOverrides extends Omit<
  LiveApplicationEvalOptions,
  "environment" | "runtime"
> {
  environment?: Environment;
  createRuntime?: (environment: Environment) => Promise<LiveRuntime>;
}

interface WorkflowPayload {
  status: string | null;
  threadId: string | null;
  state: Partial<ContentReviewStateValue> | null;
}

interface InstrumentationHandle {
  restore(): void;
}

export async function runLiveApplicationEval(
  options: LiveApplicationEvalOptions,
): Promise<LiveEvaluationResult> {
  const now = options.now ?? (() => Date.now());
  const request = options.request ?? defaultRequest;
  const appFactory = options.appFactory ?? defaultCreateApp;
  const serverFactory = options.serverFactory ?? listenOnEphemeralPort;
  const topic = options.topic ?? LIVE_CANONICAL_TOPIC;
  const approvalDecision = options.approvalDecision ?? true;
  const modelCalls: LiveModelCallRecord[] = [];
  const checks: LiveCheck[] = [];
  const startedAt = now();

  let server: OwnedLiveServer | undefined;
  let instrumentation: InstrumentationHandle | undefined;
  let initialHttpStatus: number | null = null;
  let finalHttpStatus: number | null = null;
  let initialBody: WorkflowPayload = emptyWorkflowPayload();
  let finalBody: WorkflowPayload = emptyWorkflowPayload();
  let workflowRequestError: string | null = null;
  let cleanupError: string | null = null;
  let serverClosed = false;

  try {
    instrumentation = instrumentResponsesCreate(options.runtime.openai, modelCalls, now);
    const app = appFactory(options.runtime.dependencies);
    server = await serverFactory(app);

    const healthResponse = await request(`${server.baseUrl}/health`);
    const healthBody = await readJson(healthResponse);
    checks.push({
      id: "health-http-200",
      passed: healthResponse.status === 200,
      details: `HTTP ${healthResponse.status}`,
    });
    checks.push({
      id: "health-status-ok",
      passed: isRecord(healthBody) && healthBody.status === "ok",
      details: `status=${isRecord(healthBody) ? String(healthBody.status ?? "відсутній") : "невалідний JSON"}`,
    });
    checks.push({
      id: "health-no-model-call",
      passed: modelCalls.length === 0,
      details: `callsAfterHealth=${modelCalls.length}`,
    });

    const callsBeforeInvalidInput = modelCalls.length;
    const invalidResponse = await request(`${server.baseUrl}/api/workflows/content-review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ topic: "", maxAttempts: 0 }),
    });
    await readJson(invalidResponse);
    checks.push({
      id: "invalid-input-http-400",
      passed: invalidResponse.status === 400,
      details: `HTTP ${invalidResponse.status}`,
    });
    checks.push({
      id: "invalid-input-no-model-call",
      passed: modelCalls.length === callsBeforeInvalidInput,
      details: `callsBefore=${callsBeforeInvalidInput}, callsAfter=${modelCalls.length}`,
    });

    const threadId = `lesson10-live-${Date.now()}`;
    const startResponse = await request(`${server.baseUrl}/api/workflows/content-review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ topic, maxAttempts: LIVE_MAX_ATTEMPTS, threadId }),
    });
    initialHttpStatus = startResponse.status;
    initialBody = parseWorkflowPayload(await readJson(startResponse));
    finalHttpStatus = initialHttpStatus;
    finalBody = initialBody;

    if (initialBody.status === "approval_required") {
      const resumeThreadId = initialBody.threadId ?? threadId;
      const decisionResponse = await request(
        `${server.baseUrl}/api/workflows/content-review/${encodeURIComponent(resumeThreadId)}/decision`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ shouldRetry: approvalDecision }),
        },
      );
      finalHttpStatus = decisionResponse.status;
      finalBody = parseWorkflowPayload(await readJson(decisionResponse));
    }
  } catch (error: unknown) {
    workflowRequestError = formatLiveErrorMessage(error);
  } finally {
    instrumentation?.restore();
    if (server !== undefined) {
      try {
        await server.close();
        serverClosed = true;
      } catch (error: unknown) {
        cleanupError = formatLiveErrorMessage(error);
      }
    }
  }

  const state = finalBody.state;
  const draft = typeof state?.draft === "string" ? state.draft : "";
  const output = sanitizeLiveOutput(draft);
  const topicRelated = matchesTopic(draft);
  const usage = sumUsage(modelCalls);
  const actualCostUsd = sumCost(modelCalls);
  const totalLatencyMs = Math.max(0, now() - startedAt);
  const requestedModel = options.environment.OPENROUTER_MODEL ?? DEFAULT_OPENROUTER_MODEL;
  const resolvedModels = [
    ...new Set(
      modelCalls.flatMap((call) => (call.resolvedModel === null ? [] : [call.resolvedModel])),
    ),
  ];

  checks.push({
    id: "workflow-start-http-200-or-202",
    passed: initialHttpStatus === 200 || initialHttpStatus === 202,
    details: `HTTP ${initialHttpStatus ?? "недоступний"}`,
  });
  checks.push({
    id: "workflow-final-http-200",
    passed: finalHttpStatus === 200,
    details: `HTTP ${finalHttpStatus ?? "недоступний"}`,
  });
  checks.push({
    id: "workflow-status-completed",
    passed: finalBody.status === "completed",
    details: `status=${finalBody.status ?? "недоступний"}`,
  });
  checks.push({
    id: "workflow-outcome-approved",
    passed: state?.outcome === "approved",
    details: `outcome=${String(state?.outcome ?? "недоступний")}`,
  });
  checks.push({
    id: "workflow-has-discount",
    passed: state?.hasDiscount === true && containsRequiredDiscount(draft),
    details: `hasDiscount=${String(state?.hasDiscount ?? "недоступний")}, draftContainsDiscount=${containsRequiredDiscount(draft)}`,
  });
  checks.push({
    id: "workflow-topic-related-or-safe-marker",
    passed: topicRelated,
    details: topicRelated
      ? "provider output містить тему або безпечний context marker"
      : "сигнал теми відсутній",
  });
  checks.push({
    id: "paid-model-call-observed",
    passed:
      modelCalls.length > 0 &&
      modelCalls.every(
        (call) =>
          call.resolvedModel !== null && !isFreeModel(call.resolvedModel) && call.error === null,
      ),
    details: `modelCalls=${modelCalls.length}, resolved=${JSON.stringify(resolvedModels)}`,
  });
  checks.push({
    id: "model-call-bound-two-attempts",
    passed: modelCalls.length >= 1 && modelCalls.length <= LIVE_MAX_ATTEMPTS,
    details: `modelCalls=${modelCalls.length}, maxAttempts=${LIVE_MAX_ATTEMPTS}`,
  });
  checks.push({
    id: "workflow-attempts-match-model-calls",
    passed: state?.attempts === modelCalls.length,
    details: `attempts=${String(state?.attempts ?? "недоступні")}, modelCalls=${modelCalls.length}`,
  });
  checks.push({
    id: "requested-model-matches-runtime",
    passed:
      modelCalls.length > 0 && modelCalls.every((call) => call.requestedModel === requestedModel),
    details: `configured=${requestedModel}, requested=${JSON.stringify(modelCalls.map((call) => call.requestedModel))}`,
  });
  checks.push({
    id: "provider-metrics-positive-when-present",
    passed: modelCalls.every(hasPositiveProvidedMetrics),
    details: modelCalls.every(hasPositiveProvidedMetrics)
      ? "затримка та надані token metrics позитивні"
      : "надана provider metric не є позитивною",
  });
  checks.push({
    id: "safe-output-origin",
    passed: output.length > 0 && !containsSensitiveToken(output),
    details:
      draft === ""
        ? "provider output недоступний"
        : "санітизований provider output безпечний для друку",
  });
  checks.push({
    id: "owned-resources-closed",
    passed: server !== undefined && serverClosed && cleanupError === null,
    details:
      server === undefined
        ? "server не було запущено"
        : serverClosed
          ? "server закрито"
          : "server не закрито",
  });

  if (workflowRequestError !== null) {
    checks.push({
      id: "live-http-execution",
      passed: false,
      details: workflowRequestError,
    });
  }
  if (cleanupError !== null) {
    checks.push({
      id: "cleanup-error",
      passed: false,
      details: cleanupError,
    });
  }

  const passed = checks.every((check) => check.passed);

  return {
    passed,
    provider: "OpenRouter",
    outputOrigin: output === "" ? "none" : "live-provider-response",
    output,
    model: {
      requested: requestedModel,
      resolved: resolvedModels,
      reasoningEffort: options.environment.OPENROUTER_REASONING_EFFORT,
    },
    summary: {
      initialHttpStatus,
      finalHttpStatus,
      workflowStatus: finalBody.status,
      outcome: typeof state?.outcome === "string" ? state.outcome : null,
      attempts: typeof state?.attempts === "number" ? state.attempts : null,
      hasDiscount: typeof state?.hasDiscount === "boolean" ? state.hasDiscount : null,
      topicRelated,
      modelCallCount: modelCalls.length,
      usage,
      latencyMs: totalLatencyMs,
      costUsd: actualCostUsd,
    },
    modelCalls,
    checks,
    error: workflowRequestError ?? cleanupError,
  };
}

export async function listenOnEphemeralPort(app: Express): Promise<OwnedLiveServer> {
  const server = app.listen(0, "127.0.0.1");
  let listening = false;

  try {
    await waitForServerListening(server);
    listening = true;
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Ephemeral HTTP server не повернув TCP-адресу.");
    }

    const info = address as AddressInfo;
    return {
      baseUrl: `http://127.0.0.1:${info.port}`,
      close: () => closeHttpServer(server),
    };
  } catch (error: unknown) {
    await closeHttpServer(server, listening);
    throw error;
  }
}

async function waitForServerListening(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const onListening = (): void => {
      cleanup();
      resolve();
    };
    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };
    const cleanup = (): void => {
      server.off("listening", onListening);
      server.off("error", onError);
    };

    server.once("listening", onListening);
    server.once("error", onError);
  });
}

export function sanitizeLiveOutput(text: string): string {
  return text
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/gi, "[REDACTED]")
    .replace(/OPENAI_API_KEY\s*=\s*\S+/gi, "[REDACTED]")
    .replace(/OPENROUTER_API_KEY\s*=\s*\S+/gi, "[REDACTED]")
    .slice(0, 1_200);
}

export function sanitizeLiveErrorMessage(message: string): string {
  const [firstLine = ""] = message.split(/\r?\n/u, 1);

  return firstLine
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/gi, "[REDACTED]")
    .replace(/OPENAI_API_KEY\s*=\s*\S+/gi, "[REDACTED]")
    .replace(/OPENROUTER_API_KEY\s*=\s*\S+/gi, "[REDACTED]")
    .replace(
      /\b(?:api[_-]?key|authorization|token|secret)\s*[:=]\s*["']?[^,\s}"']+/gi,
      "[REDACTED]",
    )
    .slice(0, 500);
}

export function formatLiveErrorMessage(error: unknown): string {
  let raw: string;
  if (error instanceof Error) {
    raw = error.message;
  } else if (typeof error === "string") {
    raw = error;
  } else if (isRecord(error) && typeof error.message === "string") {
    raw = error.message;
  } else {
    raw = String(error);
  }

  const sanitized = sanitizeLiveErrorMessage(raw);
  return sanitized.length > 0 ? sanitized : "Live запуск не вдався";
}

function instrumentResponsesCreate(
  openai: OpenAI,
  modelCalls: LiveModelCallRecord[],
  now: () => number,
): InstrumentationHandle {
  const responses = openai.responses as OpenAI["responses"] & {
    create: OpenAI["responses"]["create"];
  };
  const originalCreate = responses.create.bind(responses);
  let restored = false;

  responses.create = (async (...args: Parameters<typeof originalCreate>) => {
    const startedAt = now();
    const requestBody = args[0] as { model?: unknown };
    const requestedModel =
      typeof requestBody.model === "string" && requestBody.model.trim() !== ""
        ? requestBody.model
        : "unknown";

    try {
      const response = await originalCreate(...args);
      modelCalls.push({
        requestedModel,
        resolvedModel: readString((response as { model?: unknown }).model),
        usage: readUsage((response as { usage?: unknown }).usage),
        latencyMs: Math.max(0, now() - startedAt),
        costUsd: readCost(response),
        error: null,
      });
      return response;
    } catch (error: unknown) {
      modelCalls.push({
        requestedModel,
        resolvedModel: null,
        usage: null,
        latencyMs: Math.max(0, now() - startedAt),
        costUsd: null,
        error: formatLiveErrorMessage(error),
      });
      throw error;
    }
  }) as OpenAI["responses"]["create"];

  return {
    restore: () => {
      if (!restored) {
        responses.create = originalCreate;
        restored = true;
      }
    },
  };
}

function parseWorkflowPayload(value: unknown): WorkflowPayload {
  if (!isRecord(value)) {
    return emptyWorkflowPayload();
  }

  const rawState = isRecord(value.state) ? value.state : null;
  return {
    status: readString(value.status),
    threadId: readString(value.threadId),
    state: rawState as Partial<ContentReviewStateValue> | null,
  };
}

function emptyWorkflowPayload(): WorkflowPayload {
  return { status: null, threadId: null, state: null };
}

function matchesTopic(output: string): boolean {
  const normalized = output.toLocaleLowerCase("uk-UA");
  return (
    normalized.includes(LIVE_SAFE_CONTEXT_MARKER.toLocaleLowerCase("uk-UA")) ||
    (normalized.includes("колекц") && normalized.includes("одяг"))
  );
}

function isFreeModel(model: string): boolean {
  return /(?:^|[/:])free(?:$|[-:])/iu.test(model) || /openrouter\/free/iu.test(model);
}

function hasPositiveProvidedMetrics(call: LiveModelCallRecord): boolean {
  if (call.latencyMs < 0) {
    return false;
  }

  if (call.usage === null) {
    return true;
  }

  const provided = [call.usage.inputTokens, call.usage.outputTokens, call.usage.totalTokens].filter(
    (value): value is number => value !== null,
  );
  if (provided.some((value) => value < 0)) {
    return false;
  }

  return (
    provided.length === 0 ||
    (call.usage.outputTokens !== null && call.usage.outputTokens > 0) ||
    (call.usage.totalTokens !== null && call.usage.totalTokens > 0)
  );
}

function sumUsage(calls: ReadonlyArray<LiveModelCallRecord>): LiveModelUsage | null {
  if (calls.length === 0 || calls.some((call) => call.usage === null)) {
    return null;
  }

  const usages = calls.map((call) => call.usage as LiveModelUsage);

  return {
    inputTokens: sumNullable(usages.map((usage) => usage.inputTokens)),
    outputTokens: sumNullable(usages.map((usage) => usage.outputTokens)),
    totalTokens: sumNullable(usages.map((usage) => usage.totalTokens)),
  };
}

function sumNullable(values: ReadonlyArray<number | null>): number | null {
  return values.every((value) => value !== null)
    ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
    : null;
}

function sumCost(calls: ReadonlyArray<LiveModelCallRecord>): number | null {
  const costs = calls.map((call) => call.costUsd);
  return costs.length > 0 && costs.every((cost) => cost !== null)
    ? costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0)
    : null;
}

function readUsage(value: unknown): LiveModelUsage | null {
  if (!isRecord(value)) {
    return null;
  }

  const inputTokens = readNumber(value.input_tokens) ?? readNumber(value.prompt_tokens);
  const outputTokens = readNumber(value.output_tokens) ?? readNumber(value.completion_tokens);
  const totalTokens = readNumber(value.total_tokens);
  return inputTokens === null && outputTokens === null && totalTokens === null
    ? null
    : { inputTokens, outputTokens, totalTokens };
}

function readCost(value: unknown): number | null {
  if (!isRecord(value)) {
    return null;
  }

  const usage = isRecord(value.usage) ? value.usage : null;
  return (
    readNumber(usage?.cost) ??
    readNumber(usage?.cost_usd) ??
    readNumber(usage?.provider_cost_usd) ??
    readNumber(value.cost) ??
    readNumber(value.cost_usd) ??
    readNumber(value.provider_cost_usd)
  );
}

function readJson(response: LiveHttpResponse): Promise<unknown> {
  return response.json().catch(() => undefined);
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function defaultRequest(url: string, init?: RequestInit): Promise<LiveHttpResponse> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), LIVE_HTTP_TIMEOUT_MS);
  const callerSignal = init?.signal;
  const abortFromCaller = (): void => controller.abort();
  callerSignal?.addEventListener("abort", abortFromCaller, { once: true });

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
    callerSignal?.removeEventListener("abort", abortFromCaller);
  }
}

function containsSensitiveToken(text: string): boolean {
  return (
    /\bsk-[A-Za-z0-9_-]{8,}\b/iu.test(text) ||
    /(?:OPENAI|OPENROUTER)_API_KEY\s*=/iu.test(text) ||
    /\b(?:api[_-]?key|authorization|token|secret)\s*[:=]/iu.test(text)
  );
}

async function closeHttpServer(server: Server, listening = server.listening): Promise<void> {
  server.closeAllConnections();
  if (!listening && !server.listening) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error && (error as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING") {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}
```

### Крок 17. Зібрати окремий live evaluator

**Target:** `evals/live-content-review.ts` (новий файл Lesson 10).

Live evaluator зберігає межу між локальним eval і викликами OpenRouter.

```typescript
import { loadEnvironment, loadRepositoryEnvFile } from "../src/config/env.js";
import { createLesson10OpenRouterRuntime } from "../src/runtime.js";
import {
  formatLiveErrorMessage,
  runLiveApplicationEval,
  type LiveEvaluationResult,
  type LiveRuntime,
  type LiveScenarioOverrides,
} from "./live-content-review-application.js";

export {
  formatLiveErrorMessage,
  LIVE_CANONICAL_TOPIC,
  LIVE_MAX_ATTEMPTS,
  LIVE_SAFE_CONTEXT_MARKER,
  runLiveApplicationEval,
  sanitizeLiveErrorMessage,
  sanitizeLiveOutput,
} from "./live-content-review-application.js";
export type {
  LiveCheck,
  LiveEvaluationResult,
  LiveHttpRequest,
  LiveHttpResponse,
  LiveModelCallRecord,
  LiveModelUsage,
  LiveRuntime,
  LiveScenarioOverrides,
  OwnedLiveServer,
} from "./live-content-review-application.js";

export async function runLiveScenario(
  overrides: LiveScenarioOverrides = {},
): Promise<LiveEvaluationResult> {
  const environment = overrides.environment ?? loadEnvironmentWithRepositoryEnv();
  const createRuntime = overrides.createRuntime ?? createLesson10OpenRouterRuntime;
  let runtime: LiveRuntime | undefined;

  try {
    runtime = await createRuntime(environment);
    return await runLiveApplicationEval({
      ...overrides,
      environment,
      runtime,
    });
  } finally {
    await runtime?.close();
  }
}

export function printLiveEvaluation(result: LiveEvaluationResult): void {
  console.log("=== Live eval застосунку Lesson 10 OpenRouter ===");
  console.log(`Провайдер: ${result.provider}`);
  console.log(`Джерело результату: ${result.outputOrigin}`);
  console.log(`Запитана модель: ${result.model.requested ?? "недоступна"}`);
  console.log(`Фактична модель або моделі: ${JSON.stringify(result.model.resolved)}`);
  console.log(`Рівень reasoning: ${result.model.reasoningEffort}`);
  console.log(
    `HTTP: старт=${result.summary.initialHttpStatus ?? "недоступний"}, фінал=${result.summary.finalHttpStatus ?? "недоступний"}`,
  );
  console.log(
    `Workflow: status=${result.summary.workflowStatus ?? "недоступний"}, outcome=${result.summary.outcome ?? "недоступний"}, спроби=${result.summary.attempts ?? "недоступні"}`,
  );
  console.log(
    `Виклики моделі: ${result.summary.modelCallCount}; usage=${JSON.stringify(result.summary.usage)}; затримка=${result.summary.latencyMs}ms; фактична вартість USD=${result.summary.costUsd ?? "недоступна"}`,
  );
  console.log(`Санітизована чернетка провайдера: ${result.output || "недоступна"}`);
  console.log("Перевірки:");
  for (const check of result.checks) {
    console.log(`  ${check.passed ? "PASS" : "FAIL"} ${check.id}: ${check.details}`);
  }
  if (result.error !== null) {
    console.log(`Помилка: ${result.error}`);
  }
  console.log(`${result.passed ? "PASS" : "FAIL"} Live eval застосунку Lesson 10 OpenRouter`);
}

function loadEnvironmentWithRepositoryEnv() {
  loadRepositoryEnvFile();
  return loadEnvironment(process.env);
}

if (process.argv[1]?.endsWith("live-content-review.ts")) {
  try {
    const result = await runLiveScenario();
    printLiveEvaluation(result);
    if (!result.passed) {
      process.exitCode = 1;
    }
  } catch (error: unknown) {
    console.error(formatLiveErrorMessage(error));
    process.exitCode = 1;
  }
}
```

### Крок 18. Додати інтеграційні перевірки eval

**Target:** `tests/content-review-live-eval.test.ts` (новий файл Lesson 10).

Тести з’єднують offline evaluator з application contract без мережевої моделі.

```typescript
import { describe, expect, it, vi } from "vitest";
import type { Environment } from "../src/config/env.js";
import {
  formatLiveErrorMessage,
  runLiveApplicationEval,
  runLiveScenario,
  type LiveHttpRequest,
  type LiveRuntime,
  type OwnedLiveServer,
} from "../evals/live-content-review.js";

const environment: Environment = {
  PORT: 3000,
  OPENROUTER_API_KEY: "test-key",
  OPENROUTER_BASE_URL: "https://openrouter.ai/api/v1",
  OPENROUTER_HTTP_REFERER: "https://example.test/lesson10",
  OPENROUTER_APP_TITLE: "lesson10-test",
  OPENROUTER_MODEL: "~deepseek/deepseek-v4-flash-latest",
  OPENROUTER_REASONING_EFFORT: "low",
  OPENROUTER_TIMEOUT_MS: 30_000,
  OPENROUTER_MAX_OUTPUT_TOKENS: 1_600,
};

describe("Lesson 10 live application eval", () => {
  it("перевіряє HTTP application flow і зберігає фактичні provider metrics", async () => {
    const runtime = createFakeRuntime();
    const request = createPassRequest(runtime);
    const server = createFakeServer();

    const result = await runLiveApplicationEval({
      environment,
      runtime,
      appFactory: () => ({}) as never,
      serverFactory: async () => server,
      request,
      now: monotonicClock(),
    });

    expect(result.passed).toBe(true);
    expect(result.outputOrigin).toBe("live-provider-response");
    expect(result.output).toContain("L10_CTX_PROOF");
    expect(result.summary).toMatchObject({
      initialHttpStatus: 200,
      finalHttpStatus: 200,
      workflowStatus: "completed",
      outcome: "approved",
      attempts: 1,
      hasDiscount: true,
      modelCallCount: 1,
      usage: { inputTokens: 32, outputTokens: 14, totalTokens: 46 },
      costUsd: 0.0002,
    });
    expect(result.model.resolved).toEqual(["deepseek/deepseek-v4-flash-20260215"]);
    expect(server.close).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("не підсумовує відомий usage поверх другого виклику з невідомим usage", async () => {
    const runtime = createFakeRuntime();
    runtime.openai.responses.create = vi
      .fn()
      .mockResolvedValueOnce({
        status: "completed",
        model: "deepseek/deepseek-v4-flash-20260215",
        usage: { input_tokens: 32, output_tokens: 14, total_tokens: 46, cost: 0.0002 },
      })
      .mockResolvedValueOnce({
        status: "completed",
        model: "deepseek/deepseek-v4-flash-20260215",
      }) as typeof runtime.openai.responses.create;
    const request = createRequestSequence(runtime, [
      { status: 200, body: { status: "ok" } },
      { status: 400, body: { error: { code: "INVALID_INPUT" } } },
      {
        status: 202,
        body: {
          status: "approval_required",
          threadId: "thread-usage",
          state: {
            topic: "L10_CTX_PROOF",
            draft: "Чернетка без discount.",
            hasDiscount: false,
            attempts: 1,
            maxAttempts: 2,
            outcome: "awaiting_approval",
          },
        },
        callProvider: true,
      },
      {
        status: 200,
        body: {
          status: "completed",
          threadId: "thread-usage",
          state: {
            topic: "L10_CTX_PROOF",
            draft: "L10_CTX_PROOF: фінальна знижка.",
            hasDiscount: true,
            attempts: 2,
            maxAttempts: 2,
            outcome: "approved",
          },
        },
        callProvider: true,
      },
    ]);

    const result = await runLiveApplicationEval({
      environment,
      runtime,
      appFactory: () => ({}) as never,
      serverFactory: async () => createFakeServer(),
      request,
      now: monotonicClock(),
    });

    expect(result.passed).toBe(true);
    expect(result.summary.modelCallCount).toBe(2);
    expect(result.summary.usage).toBeNull();
    expect(result.summary.costUsd).toBeNull();
  });

  it("повертає FAIL для зламаного semantic contract і не ховає результат за винятком", async () => {
    const runtime = createFakeRuntime();
    const request = createRequestWithWorkflow(runtime, {
      status: 200,
      body: {
        status: "completed",
        threadId: "thread",
        state: {
          topic: "Інша тема",
          draft: "Текст без обов'язкової ознаки.",
          hasDiscount: false,
          attempts: 1,
          maxAttempts: 2,
          outcome: "rejected",
        },
      },
    });

    const result = await runLiveApplicationEval({
      environment,
      runtime,
      appFactory: () => ({}) as never,
      serverFactory: async () => createFakeServer(),
      request,
      now: monotonicClock(),
    });

    expect(result.passed).toBe(false);
    expect(result.checks.find((check) => check.id === "workflow-outcome-approved")?.passed).toBe(
      false,
    );
    expect(result.checks.find((check) => check.id === "workflow-has-discount")?.passed).toBe(false);
  });

  it("підтримує одноразовий resume і фіксує відхилений результат як FAIL", async () => {
    const runtime = createFakeRuntime();
    const request = createRequestSequence(runtime, [
      { status: 200, body: { status: "ok" } },
      { status: 400, body: { error: { code: "INVALID_INPUT" } } },
      {
        status: 202,
        body: {
          status: "approval_required",
          threadId: "thread-reject",
          state: {
            topic: "L10_CTX_PROOF",
            draft: "Чернетка без discount.",
            hasDiscount: false,
            attempts: 1,
            maxAttempts: 2,
            outcome: "awaiting_approval",
          },
        },
        callProvider: true,
      },
      {
        status: 200,
        body: {
          status: "completed",
          threadId: "thread-reject",
          state: {
            topic: "L10_CTX_PROOF",
            draft: "Чернетку відхилено.",
            hasDiscount: false,
            attempts: 1,
            maxAttempts: 2,
            outcome: "rejected",
          },
        },
      },
    ]);

    const result = await runLiveApplicationEval({
      environment,
      runtime,
      appFactory: () => ({}) as never,
      serverFactory: async () => createFakeServer(),
      request,
      approvalDecision: false,
      now: monotonicClock(),
    });

    expect(result.passed).toBe(false);
    expect(result.summary.initialHttpStatus).toBe(202);
    expect(result.summary.finalHttpStatus).toBe(200);
    expect(result.summary.modelCallCount).toBe(1);
    expect(request).toHaveBeenCalledTimes(4);
  });

  it("закриває власний server після помилки HTTP сценарію", async () => {
    const server = createFakeServer();
    const runtime = createFakeRuntime();
    const request = vi.fn<LiveHttpRequest>(async () => {
      throw new Error("provider unavailable");
    });

    const result = await runLiveApplicationEval({
      environment,
      runtime,
      appFactory: () => ({}) as never,
      serverFactory: async () => server,
      request,
      now: monotonicClock(),
    });

    expect(result.passed).toBe(false);
    expect(result.error).toBe("provider unavailable");
    expect(server.close).toHaveBeenCalledOnce();
  });

  it("завершує runtime навіть коли live eval має semantic FAIL", async () => {
    const runtime = createFakeRuntime();
    const close = vi.spyOn(runtime, "close");
    const request = createRequestWithWorkflow(runtime, {
      status: 200,
      body: {
        status: "completed",
        threadId: "thread",
        state: {
          topic: "L10_CTX_PROOF",
          draft: "Без discount.",
          hasDiscount: false,
          attempts: 1,
          maxAttempts: 2,
          outcome: "rejected",
        },
      },
    });

    const result = await runLiveScenario({
      environment,
      createRuntime: async () => runtime,
      appFactory: () => ({}) as never,
      serverFactory: async () => createFakeServer(),
      request,
      now: monotonicClock(),
    });

    expect(result.passed).toBe(false);
    expect(close).toHaveBeenCalledOnce();
  });

  it("редагує provider error і не виводить ключ", () => {
    const message = formatLiveErrorMessage(
      new Error("401 OPENROUTER_API_KEY=secret sk-1234567890abcdef authorization=Bearer abc"),
    );

    expect(message).not.toContain("secret");
    expect(message).not.toContain("sk-1234567890abcdef");
    expect(message).not.toContain("Bearer abc");
    expect(message).toContain("[REDACTED]");
  });

  it("відхиляє негативні metrics і розбіжність attempts/requested model", async () => {
    const runtime = createFakeRuntime();
    const request = vi.fn<LiveHttpRequest>(async (_url, init) => {
      if (init?.method === "POST" && String(init.body).includes('"topic":""')) {
        return { status: 400, json: async () => ({ error: { code: "INVALID_INPUT" } }) };
      }
      if (String(init?.body).includes('"maxAttempts":2')) {
        await runtime.openai.responses.create({ model: "wrong-model" });
        return {
          status: 200,
          json: async () => ({
            status: "completed",
            threadId: "thread-corrupt",
            state: {
              topic: "L10_CTX_PROOF",
              draft: "L10_CTX_PROOF: знижка.",
              hasDiscount: true,
              attempts: 2,
              maxAttempts: 2,
              outcome: "approved",
            },
          }),
        };
      }
      return { status: 200, json: async () => ({ status: "ok" }) };
    });
    runtime.openai.responses.create = vi.fn(async () => ({
      status: "completed",
      model: "deepseek/deepseek-v4-flash-20260215",
      usage: { input_tokens: -1, output_tokens: 2, total_tokens: 1 },
    })) as unknown as typeof runtime.openai.responses.create;

    const result = await runLiveApplicationEval({
      environment,
      runtime,
      appFactory: () => ({}) as never,
      serverFactory: async () => createFakeServer(),
      request,
      now: monotonicClock(),
    });

    expect(result.passed).toBe(false);
    expect(
      result.checks.find((check) => check.id === "workflow-attempts-match-model-calls")?.passed,
    ).toBe(false);
    expect(
      result.checks.find((check) => check.id === "requested-model-matches-runtime")?.passed,
    ).toBe(false);
    expect(
      result.checks.find((check) => check.id === "provider-metrics-positive-when-present")?.passed,
    ).toBe(false);
  });
});

function createFakeRuntime(): LiveRuntime {
  const openai = {
    responses: {
      create: vi.fn(async () => ({
        status: "completed",
        model: "deepseek/deepseek-v4-flash-20260215",
        output_text: "L10_CTX_PROOF: текст зі знижкою.",
        usage: {
          input_tokens: 32,
          output_tokens: 14,
          total_tokens: 46,
          cost: 0.0002,
        },
      })),
    },
  };

  return {
    openai: openai as unknown as LiveRuntime["openai"],
    dependencies: {} as LiveRuntime["dependencies"],
    close: vi.fn(async () => undefined),
  };
}

function createFakeServer(): OwnedLiveServer & { close: ReturnType<typeof vi.fn> } {
  return {
    baseUrl: "http://127.0.0.1:43123",
    close: vi.fn(async () => undefined),
  };
}

function createPassRequest(runtime: LiveRuntime): LiveHttpRequest & ReturnType<typeof vi.fn> {
  return createRequestSequence(runtime, [
    { status: 200, body: { status: "ok" } },
    { status: 400, body: { error: { code: "INVALID_INPUT" } } },
    {
      status: 200,
      body: {
        status: "completed",
        threadId: "thread-pass",
        state: {
          topic: "L10_CTX_PROOF",
          draft: "L10_CTX_PROOF: Нова колекція зі знижкою 15%.",
          hasDiscount: true,
          attempts: 1,
          maxAttempts: 2,
          outcome: "approved",
        },
      },
      callProvider: true,
    },
  ]);
}

function createRequestWithWorkflow(
  runtime: LiveRuntime,
  workflow: { status: number; body: unknown },
): LiveHttpRequest & ReturnType<typeof vi.fn> {
  return createRequestSequence(runtime, [
    { status: 200, body: { status: "ok" } },
    { status: 400, body: { error: { code: "INVALID_INPUT" } } },
    { ...workflow, callProvider: true },
  ]);
}

function createRequestSequence(
  runtime: LiveRuntime,
  responses: Array<{ status: number; body: unknown; callProvider?: boolean }>,
): LiveHttpRequest & ReturnType<typeof vi.fn> {
  return vi.fn<LiveHttpRequest>(async () => {
    const next = responses.shift();
    if (next === undefined) {
      throw new Error("unexpected HTTP request");
    }
    if (next.callProvider) {
      await runtime.openai.responses.create({ model: "~deepseek/deepseek-v4-flash-latest" });
    }
    return {
      status: next.status,
      json: async () => next.body,
    };
  });
}

function monotonicClock(): () => number {
  let current = 0;
  return () => (current += 10);
}
```

### Крок 19. Запустити локальний graph smoke

**Target:** `scripts/smoke-content-review-graph.ts` (новий файл Lesson 10).

Smoke перевіряє завершений шлях генерації та рішення на детермінованих даних.

```typescript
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
```

### Крок 20. Додати live demo сценарій

**Target:** `scripts/run-content-review-live-demo.ts` (новий файл Lesson 10).

Окремий запуск надсилає синтетичну тему до OpenRouter і не є потрібним для offline приймання.

```typescript
import { loadEnvironment, loadRepositoryEnvFile } from "../src/config/env.js";
import {
  createLesson10OpenRouterRuntime,
  REPORT_MODEL_SOURCE,
  type Lesson10OpenRouterRuntime,
} from "../src/runtime.js";
import { containsRequiredDiscount } from "../src/services/content-review-graph.js";

export const LIVE_CANONICAL_TOPIC =
  "Напиши коротку пропозицію курсу L10_CTX_PROOF з окремим словом «знижка».";

interface LiveModelCall {
  requestedModel: string;
  resolvedModel: string;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  latencyMs: number;
  costUsd: number | null;
}

export function sanitizeLiveErrorMessage(message: string): string {
  const [firstLine = ""] = message.split(/\r?\n/u, 1);

  return firstLine
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/giu, "[REDACTED]")
    .replace(/OPENAI_API_KEY\s*=\s*\S+/giu, "[REDACTED]")
    .replace(/OPENROUTER_API_KEY\s*=\s*\S+/giu, "[REDACTED]")
    .replace(
      /\b(?:api[_-]?key|authorization|token|secret)\s*[:=]\s*["']?[^,\s}"']+/giu,
      "[REDACTED]",
    )
    .slice(0, 500);
}

export function formatLiveErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Lesson 10 OpenRouter live demo failed";
  const sanitized = sanitizeLiveErrorMessage(raw);
  return sanitized === "" ? "Lesson 10 OpenRouter live demo failed" : sanitized;
}

export async function runLiveScenario(): Promise<{
  passed: boolean;
  modelCalls: LiveModelCall[];
}> {
  loadRepositoryEnvFile();
  const environment = loadEnvironment(process.env);
  const modelCalls: LiveModelCall[] = [];
  let runtime: Lesson10OpenRouterRuntime | undefined;

  try {
    runtime = await createLesson10OpenRouterRuntime(environment);
    const activeRuntime = runtime;
    const workflow = activeRuntime.dependencies.contentReview;

    if (workflow === undefined) {
      throw new Error("Lesson 10 OpenRouter runtime не налаштував Content Review workflow.");
    }

    const originalCreate = activeRuntime.openai.responses.create.bind(
      activeRuntime.openai.responses,
    );
    (activeRuntime.openai.responses as { create: typeof originalCreate }).create = (async (
      ...args: Parameters<typeof originalCreate>
    ) => {
      const startedAt = Date.now();
      const request = args[0] as { model?: string };
      const response = (await originalCreate(...args)) as unknown as {
        model?: string;
        usage?: {
          input_tokens?: number;
          output_tokens?: number;
          total_tokens?: number;
          cost?: number;
        };
      };

      modelCalls.push({
        requestedModel: request.model ?? "unknown",
        resolvedModel: response.model ?? request.model ?? "unknown",
        inputTokens: response.usage?.input_tokens ?? null,
        outputTokens: response.usage?.output_tokens ?? null,
        totalTokens: response.usage?.total_tokens ?? null,
        latencyMs: Date.now() - startedAt,
        costUsd: response.usage?.cost ?? null,
      });

      return response;
    }) as unknown as typeof originalCreate;

    const threadId = `lesson10-live-${Date.now()}`;
    const initial = await workflow.start(
      { topic: LIVE_CANONICAL_TOPIC, maxAttempts: 2 },
      { threadId },
    );
    const completed =
      initial.status === "approval_required" ? await workflow.resume(true, { threadId }) : initial;
    const passed =
      completed.status === "completed" &&
      completed.state.outcome === "approved" &&
      containsRequiredDiscount(completed.state.draft) &&
      modelCalls.length >= 1 &&
      modelCalls.every(
        (call) => call.requestedModel === activeRuntime.agentsModelConfiguration.model,
      );

    console.log("=== Lesson 10 OpenRouter LangGraph Live Demo ===");
    console.log(`Model source: ${REPORT_MODEL_SOURCE}`);
    console.log(`Requested model: ${activeRuntime.agentsModelConfiguration.model}`);
    console.log(`Resolved models: ${JSON.stringify(modelCalls.map((call) => call.resolvedModel))}`);
    console.log(`Reasoning effort: ${environment.OPENROUTER_REASONING_EFFORT}`);
    console.log(`Workflow status: ${completed.status}`);
    console.log(`Workflow outcome: ${completed.state.outcome}`);
    console.log(`Attempts: ${completed.state.attempts}`);
    console.log(
      `Tokens: ${JSON.stringify(
        modelCalls.map((call) => ({
          input: call.inputTokens,
          output: call.outputTokens,
          total: call.totalTokens,
        })),
      )}`,
    );
    console.log(`Latency ms: ${JSON.stringify(modelCalls.map((call) => call.latencyMs))}`);
    console.log(`Provider cost USD: ${JSON.stringify(modelCalls.map((call) => call.costUsd))}`);
    console.log(`${passed ? "PASS" : "FAIL"} Lesson 10 OpenRouter live LangGraph demo`);

    return { passed, modelCalls };
  } finally {
    await runtime?.close();
  }
}
```

### Крок 21. Перевірити публічний каталог моделей

**Target:** `scripts/verify-content-review-catalog.ts` (новий файл Lesson 10).

Ця окрема перевірка читає каталог провайдера; вона не підбирає запасну модель і не змінює OPENROUTER_MODEL.

```typescript
import { DEFAULT_OPENROUTER_MODEL } from "../src/config/openrouter.js";
import { loadRepositoryEnvFile } from "../src/config/env.js";
import { REPORT_MODEL_SOURCE } from "../src/runtime.js";

const MODELS_API_URL = "https://openrouter.ai/api/v1/models";
const REQUIRED_PARAMETERS = [
  "tools",
  "tool_choice",
  "reasoning",
  "response_format",
  "structured_outputs",
] as const;
// Catalogs may keep the legacy capability label while requests use the current wire field.
const COMPLETION_TOKEN_PARAMETERS = ["max_completion_tokens", "max_tokens"] as const;
const CANONICAL_MODEL = "~deepseek/deepseek-v4-flash-latest";

interface OpenRouterCatalogModel {
  id: string;
  alias_target?: {
    name?: string;
    slug?: string;
  } | null;
  context_length?: number | null;
  expiration_date?: string | null;
  pricing?: {
    prompt?: string;
    completion?: string;
    input_cache_read?: string;
  };
  architecture?: {
    input_modalities?: string[];
    output_modalities?: string[];
  };
  supported_parameters?: string[];
  top_provider?: {
    context_length?: number | null;
    max_completion_tokens?: number | null;
  };
}

interface OpenRouterCatalogResponse {
  data?: OpenRouterCatalogModel[];
}

interface ModelCatalogResult {
  checkedAt: string;
  model: string;
  aliasTarget: string | null;
  promptPricePerToken: number | null;
  completionPricePerToken: number | null;
  cacheReadPricePerToken: number | null;
  textInput: boolean;
  textOutput: boolean;
  missingParameters: string[];
  contextLength: number | null;
  maxCompletionTokens: number | null;
  expirationDate: string | null;
  passed: boolean;
}

export async function verifyModelCatalog(
  model: string,
  fetchImplementation: typeof fetch = fetch,
): Promise<ModelCatalogResult> {
  const response = await fetchImplementation(MODELS_API_URL, {
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(`OpenRouter Models API повернув HTTP ${response.status}.`);
  }

  const payload = (await response.json()) as OpenRouterCatalogResponse;
  const entry = payload.data?.find((candidate) => candidate.id === model);

  if (entry === undefined) {
    throw new Error(`Модель ${model} відсутня в актуальному OpenRouter catalog.`);
  }

  const parameters = new Set(entry.supported_parameters ?? []);
  const missingParameters: string[] = REQUIRED_PARAMETERS.filter(
    (parameter) => !parameters.has(parameter),
  );
  if (!COMPLETION_TOKEN_PARAMETERS.some((parameter) => parameters.has(parameter))) {
    missingParameters.push("max_completion_tokens (or legacy max_tokens)");
  }
  const promptPricePerToken = parseCatalogPrice(entry.pricing?.prompt);
  const completionPricePerToken = parseCatalogPrice(entry.pricing?.completion);
  const cacheReadPricePerToken = parseCatalogPrice(entry.pricing?.input_cache_read);
  const textInput = entry.architecture?.input_modalities?.includes("text") === true;
  const textOutput = entry.architecture?.output_modalities?.includes("text") === true;
  const expirationDate = entry.expiration_date ?? null;
  const notExpired = expirationDate === null || new Date(expirationDate).getTime() > Date.now();
  const aliasTarget = entry.alias_target?.slug ?? null;
  const canonicalAliasIsValid =
    model !== CANONICAL_MODEL ||
    (aliasTarget !== null && aliasTarget.startsWith("deepseek/deepseek-v4-flash-"));

  return {
    checkedAt: new Date().toISOString(),
    model,
    aliasTarget,
    promptPricePerToken,
    completionPricePerToken,
    cacheReadPricePerToken,
    textInput,
    textOutput,
    missingParameters,
    contextLength: entry.context_length ?? null,
    maxCompletionTokens: entry.top_provider?.max_completion_tokens ?? null,
    expirationDate,
    passed:
      promptPricePerToken !== null &&
      completionPricePerToken !== null &&
      textInput &&
      textOutput &&
      missingParameters.length === 0 &&
      notExpired &&
      canonicalAliasIsValid,
  };
}

function parseCatalogPrice(value: string | undefined): number | null {
  if (typeof value !== "string" || value.trim() === "") {
    return null;
  }

  const price = Number(value);
  return Number.isFinite(price) && price >= 0 ? price : null;
}

function resolveCatalogModel(source: Readonly<Record<string, unknown>>): string {
  return readOptionalModel(source.OPENROUTER_MODEL) ?? DEFAULT_OPENROUTER_MODEL;
}

function readOptionalModel(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

loadRepositoryEnvFile();

const configuredModel = resolveCatalogModel(process.env);
const results: ModelCatalogResult[] = [];

for (const model of [configuredModel]) {
  results.push(await verifyModelCatalog(model));
}

console.log(
  JSON.stringify(
    {
      modelSource: REPORT_MODEL_SOURCE,
      model: results[0],
      verificationScope: "PUBLIC_MODEL_METADATA",
      responsesApi: {
        status: "REQUIRES_SEPARATE_OFFICIAL_DOCUMENTATION_CHECK",
      },
    },
    null,
    2,
  ),
);
const passed = configuredModel === CANONICAL_MODEL && results.every((result) => result.passed);
console.log(`${passed ? "PASS" : "FAIL"} OpenRouter LangGraph catalog contract`);

if (!passed) {
  process.exitCode = 1;
}
```

### Крок 22. Додати командний demo для нового workflow

**Target:** `src/demo-content-review.ts` (новий файл Lesson 10).

Цей невеликий сценарій показує готовий workflow з термінала й залишається окремим від постійного HTTP server.

```typescript
import {
  formatLiveErrorMessage,
  runLiveScenario,
} from "../scripts/run-content-review-live-demo.js";

try {
  const { passed } = await runLiveScenario();
  if (!passed) {
    process.exitCode = 1;
  }
} catch (error) {
  console.error(formatLiveErrorMessage(error));
  process.exitCode = 1;
}
```

## Перевірки студентської копії

З кореня практичного репозиторію під час роботи можна запускати `yarn student:test 10 openrouter` і `yarn student:eval 10 openrouter`. Для здачі виконайте `yarn student:check 10 openrouter`.

Повна перевірка охоплює `my-dev/lesson-10-langgraph-openrouter/`, зокрема тести, офлайн-оцінювання, локальну HTTP-перевірку та збірку. Дочекайтеся `PASS student:check 10 openrouter` і звірте фактичні підсумки без `todo` та `skipped`.

Команди перевірки еталона наведено в [інструкції для викладача](./instructor-guide.md).

## Відновлення рішення для звіту Agents SDK

Цей протокол стосується лише `POST /api/agents/report/:runId/decision` збереженого approval `publish_report`. Він не змінює окремий PostgreSQL-процес погодження запису каталогу в Lessons 13–15. Після HTTP `202` очікуване рішення залишається пов’язаним із тим самим `runId` до завершення run. Якщо runner завершується помилкою до першого запису, API повертає HTTP `502` з кодом `AGENTS_SDK_ERROR`; повторіть `POST /api/agents/report/<той самий runId>/decision` з тим самим значенням, наприклад `{ "approved": true }` – не створюйте новий run і не змінюйте рішення. Перше прийняте рішення фіксує вибір: протилежне рішення або паралельний запит, поки перше ще виконується, повертає HTTP `409` з кодом `APPROVAL_CONFLICT`. Після успішного завершення старий `runId` вже використаний і повертає HTTP `404`.

Якщо виклик збереження звіту завершився помилкою, API повертає HTTP `409` з кодом `APPROVAL_INDETERMINATE`, бо невідомо, чи запис відбувся. Цей стан зберігає `runId`, але блокує будь-який наступний запис; навіть протилежне значення `approved` повертає `APPROVAL_INDETERMINATE`. Звірте `reportId` і наявний результат вручну, перш ніж вирішувати, що робити далі. Не надсилайте автоматично ще один запит запису. Якщо звіт уже збережено, а пізніший крок runner упав, повтор того самого рішення не виконує `save` вдруге. Зберігання сесій, очікуваних рішень і публікацій лишається в межах процесу; це не гарантія постійного сховища чи exactly-once виконання.
