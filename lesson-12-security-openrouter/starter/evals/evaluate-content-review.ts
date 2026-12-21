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
