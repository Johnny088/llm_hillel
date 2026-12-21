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
