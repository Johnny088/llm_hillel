import type OpenAI from "openai";
import { agentLoopEvalCases, type AgentLoopEvalCase, type RecordedToolOutcome } from "./cases.js";
import {
  AgentLoop,
  AgentToolError,
  type AgentLoopResult,
  type AgentModelClient,
  type AgentModelTurn,
  type AgentTool,
  type AgentToolExecutionResult,
  type AgentToolValidationResult,
} from "../src/services/agent-loop.js";

export interface AgentLoopEvalResult {
  id: string;
  passed: boolean;
  failures: string[];
  result: AgentLoopResult;
}

export type RecordedInputMutation = (
  input: OpenAI.Responses.ResponseInputItem[],
  modelCallIndex: number,
) => OpenAI.Responses.ResponseInputItem[];

export interface AgentLoopEvalOptions {
  mutateInput?: RecordedInputMutation;
}

class RecordedModelClient implements AgentModelClient {
  private index = 0;

  public constructor(
    private readonly turns: ReadonlyArray<AgentModelTurn>,
    private readonly mutateInput?: RecordedInputMutation,
  ) {}

  public async create(
    input: OpenAI.Responses.ResponseInputItem[],
    signal?: AbortSignal,
  ): Promise<AgentModelTurn> {
    if (signal?.aborted) {
      throw createAbortError();
    }

    const observedInput = this.mutateInput?.([...input], this.index) ?? input;
    const previousTurn = this.turns[this.index - 1];

    if (previousTurn !== undefined) {
      validateRecordedToolObservations(previousTurn, observedInput);
    }

    const turn = this.turns[this.index];
    this.index += 1;

    if (turn === undefined) {
      throw new Error("Recorded model turn відсутній.");
    }

    return turn;
  }
}

class RecordedKnowledgeTool implements AgentTool {
  public readonly name = "search_course_knowledge";
  public readonly idempotent = true;
  public readonly definition = {
    type: "function",
    name: this.name,
    description: "Recorded knowledge search for offline evals.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
      },
      required: ["query"],
      additionalProperties: false,
    },
    strict: true,
  } as const;
  private executionIndex = 0;

  public constructor(private readonly outcomes: ReadonlyArray<RecordedToolOutcome>) {}

  public validateArguments(input: unknown): AgentToolValidationResult {
    if (
      input === null ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      typeof (input as Record<string, unknown>).query !== "string" ||
      ((input as Record<string, unknown>).query as string).trim() === ""
    ) {
      return {
        success: false,
        message: "query має бути непорожнім рядком.",
      };
    }

    const query = ((input as Record<string, unknown>).query as string).trim();

    return {
      success: true,
      value: { query },
      safeArguments: { queryLength: query.length },
    };
  }

  public async execute(
    _argumentsValue: Readonly<Record<string, unknown>>,
    signal?: AbortSignal,
  ): Promise<AgentToolExecutionResult> {
    if (signal?.aborted) {
      throw createAbortError();
    }

    const outcome = this.outcomes[this.executionIndex] ?? "success";
    this.executionIndex += 1;

    if (outcome === "transient_error") {
      throw new AgentToolError(
        "UPSTREAM_UNAVAILABLE",
        "Навчальний сервіс тимчасово недоступний.",
        true,
      );
    }

    if (outcome === "permanent_error") {
      throw new AgentToolError("TOOL_EXECUTION_ERROR", "Інструмент не зміг виконати запит.", false);
    }

    return {
      output: JSON.stringify({
        status: "ok",
        matches: [
          {
            label: "[C1]",
            text: "Recorded grounded fact.",
          },
        ],
      }),
      metadata: {
        citations: [
          {
            label: "C1",
            source: "recorded-source.md",
            chunkId: "recorded-chunk",
            score: 1,
          },
        ],
      },
    };
  }
}

export async function evaluateAgentLoopCases(
  cases: ReadonlyArray<AgentLoopEvalCase> = agentLoopEvalCases,
  options: AgentLoopEvalOptions = {},
): Promise<AgentLoopEvalResult[]> {
  const results: AgentLoopEvalResult[] = [];

  for (const evalCase of cases) {
    results.push(await evaluateCase(evalCase, options));
  }

  return results;
}

async function evaluateCase(
  evalCase: AgentLoopEvalCase,
  options: AgentLoopEvalOptions,
): Promise<AgentLoopEvalResult> {
  const modelClient = new RecordedModelClient(evalCase.turns, options.mutateInput);
  const tool = new RecordedKnowledgeTool(evalCase.toolOutcomes ?? []);
  const controller = new AbortController();
  const loop = new AgentLoop(modelClient, [tool], {
    maxSteps: evalCase.maxSteps ?? 5,
    repeatedToolCallLimit: 3,
    maxToolAttempts: 3,
    retryDelayMs: 0,
    sleep: async () => undefined,
  });

  if (evalCase.abortBeforeRun === true) {
    controller.abort();
  }

  const result = await loop.run(evalCase.prompt, controller.signal);
  const expected = evalCase.expected;
  const failures: string[] = [];

  compare(failures, "stopReason", result.stopReason, expected.stopReason);
  compare(failures, "modelCallCount", result.metrics.modelCallCount, expected.modelCallCount);
  compare(failures, "toolCallCount", result.metrics.toolCallCount, expected.toolCallCount);
  compare(
    failures,
    "toolExecutionAttemptCount",
    result.metrics.toolExecutionAttemptCount,
    expected.toolExecutionAttemptCount,
  );
  compare(failures, "totalTokens", result.metrics.tokenUsage.totalTokens, expected.totalTokens);

  if (result.metrics.modelCallCount > (evalCase.maxSteps ?? 5)) {
    failures.push("modelCallCount перевищив maxSteps.");
  }

  if (expected.modelCallCount > 0 && result.metrics.tokenUsage.totalTokens <= 0) {
    failures.push("token usage відсутній для виконаних model calls.");
  }

  const stopEvent = result.trace.at(-1);

  if (stopEvent?.type !== "agent_stop" || stopEvent.stopReason !== result.stopReason) {
    failures.push("trace не містить коректний фінальний stop reason.");
  }

  return {
    id: evalCase.id,
    passed: failures.length === 0,
    failures,
    result,
  };
}

function validateRecordedToolObservations(
  previousTurn: AgentModelTurn,
  input: ReadonlyArray<OpenAI.Responses.ResponseInputItem>,
): void {
  const calls = previousTurn.outputItems.filter(
    (item): item is OpenAI.Responses.ResponseFunctionToolCall => item.type === "function_call",
  );

  for (const call of calls) {
    const observations = input.filter(
      (
        item,
      ): item is Extract<OpenAI.Responses.ResponseInputItem, { type: "function_call_output" }> =>
        item.type === "function_call_output",
    );
    const matching = observations.filter((observation) => observation.call_id === call.call_id);

    if (matching.length !== 1) {
      throw new Error(
        `Recorded model observation для ${call.call_id} відсутній або має неправильний call_id.`,
      );
    }

    const observation = matching[0];
    if (typeof observation?.output !== "string" || observation.output.trim() === "") {
      throw new Error(`Recorded model observation для ${call.call_id} порожній.`);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(observation.output) as unknown;
    } catch {
      throw new Error(`Recorded model observation для ${call.call_id} не є JSON.`);
    }

    const expectedError = isInvalidRecordedArguments(call.arguments);
    if (expectedError) {
      if (!isErrorObservation(parsed, "INVALID_TOOL_ARGUMENTS")) {
        throw new Error(
          `Recorded model observation для ${call.call_id} не містить очікуваної помилки.`,
        );
      }
      continue;
    }

    if (
      !isRecord(parsed) ||
      parsed.status !== "ok" ||
      !Array.isArray(parsed.matches) ||
      parsed.matches.length === 0 ||
      !isRecord(parsed.matches[0]) ||
      parsed.matches[0].label !== "[C1]" ||
      parsed.matches[0].text !== "Recorded grounded fact."
    ) {
      throw new Error(
        `Recorded model observation для ${call.call_id} не містить очікуваного output.`,
      );
    }
  }
}

function isInvalidRecordedArguments(rawArguments: string): boolean {
  try {
    const parsed = JSON.parse(rawArguments) as unknown;
    return !isRecord(parsed) || typeof parsed.query !== "string" || parsed.query.trim() === "";
  } catch {
    return true;
  }
}

function isErrorObservation(value: unknown, code: string): boolean {
  return isRecord(value) && value.status === "error" && value.code === code;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function compare(
  failures: string[],
  field: string,
  actual: string | number,
  expected: string | number,
): void {
  if (actual !== expected) {
    failures.push(`${field}: expected=${expected}, actual=${actual}`);
  }
}

function createAbortError(): Error {
  const error = new Error("Operation aborted.");
  error.name = "AbortError";
  return error;
}
