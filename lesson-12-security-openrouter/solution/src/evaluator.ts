import { createHash } from "node:crypto";
import {
  parseContentReviewEvalDataset,
  type ContentReviewEvalCase,
} from "../evals/observability-cases.js";
import type {
  ContentReviewAdapterResult,
  ContentReviewEvalAdapter,
  EvalConfiguration,
} from "./agent-adapter.js";
import { gradeContentReviewCase } from "./graders.js";
import type { QualityJudge, QualityJudgeResult } from "./judge.js";
import {
  summarizeModelObservations,
  type ModelCallObservation,
  type ModelObservationSummary,
} from "./model-observation.js";
import { calculateObservationCost, type ObservationCostSummary } from "./pricing.js";

export type EvaluationMode = "live" | "offline-fixture";
export type EvalCaseStatus = "passed" | "failed" | "errored";

export interface EvalCaseError {
  name: string;
  message: string;
}

export interface EvalCaseResult {
  id: string;
  status: EvalCaseStatus;
  failures: string[];
  error?: EvalCaseError;
  agentLatencyMs: number;
  judgeLatencyMs: number;
  totalLatencyMs: number;
  expectedAgentModelCalls: number;
  expectedJudgeModelCalls: number;
  expectedModelCalls: number;
  modelObservations: ModelCallObservation[];
  agentResult?: ContentReviewAdapterResult;
  judgeResult?: QualityJudgeResult;
}

export interface EvalRunSummary {
  totalCases: number;
  passed: number;
  failed: number;
  errored: number;
  successRate: number;
  errorRate: number;
  averageAgentLatencyMs: number;
  averageJudgeLatencyMs: number;
  averageLatencyMs: number;
  observations: ModelObservationSummary;
  agentObservations: ModelObservationSummary;
  judgeObservations: ModelObservationSummary;
  cost: ObservationCostSummary;
  agentCost: ObservationCostSummary;
  judgeCost: ObservationCostSummary;
  maxCostUsd: number;
  budgetExceeded: boolean | null;
}

export interface EvalRunReport {
  configuration: EvalConfiguration;
  mode: EvaluationMode;
  datasetFingerprint: string;
  results: EvalCaseResult[];
  summary: EvalRunSummary;
}

export interface SuccessRateGateResult {
  strategy: "per-configuration" | "aggregate-identical-model";
  passed: boolean;
  observedSuccessRate: number;
  minimumSuccessRate: number;
  failingConfigurations: string[];
}

export interface RunEvaluationOptions {
  adapter: ContentReviewEvalAdapter;
  configuration: EvalConfiguration;
  dataset: ReadonlyArray<ContentReviewEvalCase>;
  judge?: QualityJudge;
  mode: EvaluationMode;
  maxCostUsd: number;
}

export async function evaluateCase(options: {
  adapter: ContentReviewEvalAdapter;
  configuration: EvalConfiguration;
  evalCase: ContentReviewEvalCase;
  judge?: QualityJudge;
  mode?: EvaluationMode;
}): Promise<EvalCaseResult> {
  const observations: ModelCallObservation[] = [];
  const startedAt = performance.now();
  const agentStartedAt = performance.now();
  let agentLatencyMs = 0;
  let judgeLatencyMs = 0;
  let expectedAgentModelCalls = 0;
  let expectedJudgeModelCalls = 0;
  let agentResult: ContentReviewAdapterResult | undefined;
  let judgeResult: QualityJudgeResult | undefined;
  const failures: string[] = [];

  try {
    agentResult = await options.adapter.run(
      options.evalCase,
      options.configuration,
      (observation) => observations.push(observation),
      (callCount) => {
        expectedAgentModelCalls = callCount;
      },
    );
    agentLatencyMs = agentResult.agentLatencyMs;
    expectedAgentModelCalls = agentResult.generatorCallCount;
    const deterministicGrade = gradeContentReviewCase(
      options.evalCase,
      agentResult,
      options.mode ?? "offline-fixture",
    );
    failures.push(...deterministicGrade.failures);

    if (deterministicGrade.passed && options.evalCase.qualityRubric !== undefined) {
      if (options.judge === undefined) {
        throw new Error(`EvalCase "${options.evalCase.id}" потребує налаштований LLM-as-a-Judge.`);
      }

      expectedJudgeModelCalls = 1;
      const judgeStartedAt = performance.now();
      try {
        judgeResult = await options.judge.grade(
          {
            caseId: options.evalCase.id,
            topic: options.evalCase.topic,
            draft: agentResult.state.draft,
            rubric: options.evalCase.qualityRubric,
          },
          (observation) => observations.push(observation),
        );
      } finally {
        judgeLatencyMs = performance.now() - judgeStartedAt;
      }

      if (!judgeResult.passed) {
        failures.push(`LLM-as-a-Judge: ${judgeResult.summary}`);
        failures.push(
          ...judgeResult.failedCriteria.map((criterion) => `Не виконано: ${criterion}`),
        );
      }
    }

    return {
      id: options.evalCase.id,
      status: failures.length === 0 ? "passed" : "failed",
      failures,
      agentLatencyMs,
      judgeLatencyMs,
      totalLatencyMs: performance.now() - startedAt,
      expectedAgentModelCalls,
      expectedJudgeModelCalls,
      expectedModelCalls: expectedAgentModelCalls + expectedJudgeModelCalls,
      modelObservations: observations,
      agentResult,
      ...(judgeResult === undefined ? {} : { judgeResult }),
    };
  } catch (error: unknown) {
    if (agentLatencyMs === 0) {
      agentLatencyMs = performance.now() - agentStartedAt;
    }

    const normalizedError = normalizeError(error);

    return {
      id: options.evalCase.id,
      status: "errored",
      failures: [],
      error: normalizedError,
      agentLatencyMs,
      judgeLatencyMs,
      totalLatencyMs: performance.now() - startedAt,
      expectedAgentModelCalls,
      expectedJudgeModelCalls,
      expectedModelCalls: expectedAgentModelCalls + expectedJudgeModelCalls,
      modelObservations: observations,
      ...(agentResult === undefined ? {} : { agentResult }),
    };
  }
}

export async function runEvaluation(options: RunEvaluationOptions): Promise<EvalRunReport> {
  if (options.configuration.id.trim() === "" || options.configuration.model.trim() === "") {
    throw new Error("Eval configuration потребує непорожні id та model.");
  }

  if (!Number.isFinite(options.maxCostUsd) || options.maxCostUsd <= 0) {
    throw new RangeError("maxCostUsd має бути додатним числом.");
  }

  const dataset = parseContentReviewEvalDataset(options.dataset);
  const results: EvalCaseResult[] = [];

  for (const evalCase of dataset) {
    results.push(
      await evaluateCase({
        adapter: options.adapter,
        configuration: options.configuration,
        evalCase,
        mode: options.mode,
        ...(options.judge === undefined ? {} : { judge: options.judge }),
      }),
    );
  }

  return {
    configuration: options.configuration,
    mode: options.mode,
    datasetFingerprint: createDatasetFingerprint(dataset),
    results,
    summary: createRunSummary(results, options.mode, options.maxCostUsd),
  };
}

function getRequestSignature(
  configuration: Pick<EvalConfiguration, "model" | "providerSort" | "promptCacheKey">,
): string {
  return `${configuration.model}|${configuration.providerSort ?? ""}|${configuration.promptCacheKey ?? ""}`;
}

export function evaluateSuccessRateGate(
  reports: ReadonlyArray<
    Pick<EvalRunReport, "configuration"> & {
      summary: Pick<EvalRunSummary, "passed" | "totalCases" | "successRate">;
    }
  >,
  minimumSuccessRate: number,
): SuccessRateGateResult {
  if (reports.length === 0) {
    throw new Error("Success-rate gate потребує хоча б один eval report.");
  }
  if (!Number.isFinite(minimumSuccessRate) || minimumSuccessRate < 0 || minimumSuccessRate > 1) {
    throw new RangeError("minimumSuccessRate має бути числом від 0 до 1.");
  }

  const usesIdenticalRequestConfiguration =
    new Set(reports.map((report) => getRequestSignature(report.configuration))).size === 1;
  if (usesIdenticalRequestConfiguration) {
    const totalCases = reports.reduce((total, report) => total + report.summary.totalCases, 0);
    const passedCases = reports.reduce((total, report) => total + report.summary.passed, 0);
    const observedSuccessRate = totalCases === 0 ? 0 : passedCases / totalCases;
    return {
      strategy: "aggregate-identical-model",
      passed: observedSuccessRate >= minimumSuccessRate,
      observedSuccessRate,
      minimumSuccessRate,
      failingConfigurations: [],
    };
  }

  const failingConfigurations = reports
    .filter((report) => report.summary.successRate < minimumSuccessRate)
    .map((report) => report.configuration.id);
  return {
    strategy: "per-configuration",
    passed: failingConfigurations.length === 0,
    observedSuccessRate: Math.min(...reports.map((report) => report.summary.successRate)),
    minimumSuccessRate,
    failingConfigurations,
  };
}

export function createRunSummary(
  results: ReadonlyArray<EvalCaseResult>,
  mode: EvaluationMode,
  maxCostUsd: number,
): EvalRunSummary {
  const passed = results.filter((result) => result.status === "passed").length;
  const failed = results.filter((result) => result.status === "failed").length;
  const errored = results.filter((result) => result.status === "errored").length;
  const expectedModelCalls = results.reduce(
    (total, result) => total + result.expectedModelCalls,
    0,
  );
  const expectedAgentModelCalls = results.reduce(
    (total, result) => total + result.expectedAgentModelCalls,
    0,
  );
  const expectedJudgeModelCalls = results.reduce(
    (total, result) => total + result.expectedJudgeModelCalls,
    0,
  );
  const modelObservations = results.flatMap((result) => result.modelObservations);
  const agentModelObservations = modelObservations.filter(
    (observation) => observation.kind === "agent",
  );
  const judgeModelObservations = modelObservations.filter(
    (observation) => observation.kind === "judge",
  );
  const observations = summarizeModelObservations(modelObservations, expectedModelCalls);
  const agentObservations = summarizeModelObservations(
    agentModelObservations,
    expectedAgentModelCalls,
  );
  const judgeObservations = summarizeModelObservations(
    judgeModelObservations,
    expectedJudgeModelCalls,
  );
  const cost = calculateObservationCost(modelObservations, {
    expectedModelCalls,
    mode,
  });
  const agentCost = calculateObservationCost(agentModelObservations, {
    expectedModelCalls: expectedAgentModelCalls,
    mode,
  });
  const judgeCost = calculateObservationCost(judgeModelObservations, {
    expectedModelCalls: expectedJudgeModelCalls,
    mode,
  });
  const totalAgentLatencyMs = results.reduce((total, result) => total + result.agentLatencyMs, 0);
  const totalJudgeLatencyMs = results.reduce((total, result) => total + result.judgeLatencyMs, 0);
  const totalLatencyMs = results.reduce((total, result) => total + result.totalLatencyMs, 0);

  return {
    totalCases: results.length,
    passed,
    failed,
    errored,
    successRate: results.length === 0 ? 0 : passed / results.length,
    errorRate: results.length === 0 ? 0 : errored / results.length,
    averageAgentLatencyMs: results.length === 0 ? 0 : totalAgentLatencyMs / results.length,
    averageJudgeLatencyMs:
      expectedJudgeModelCalls === 0 ? 0 : totalJudgeLatencyMs / expectedJudgeModelCalls,
    averageLatencyMs: results.length === 0 ? 0 : totalLatencyMs / results.length,
    observations,
    agentObservations,
    judgeObservations,
    cost,
    agentCost,
    judgeCost,
    maxCostUsd,
    budgetExceeded: cost.estimatedCostUsd === null ? null : cost.estimatedCostUsd > maxCostUsd,
  };
}

function createDatasetFingerprint(dataset: ReadonlyArray<ContentReviewEvalCase>): string {
  return createHash("sha256").update(JSON.stringify(dataset)).digest("hex").slice(0, 16);
}

function normalizeError(error: unknown): EvalCaseError {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: sanitizeErrorMessage(error.message),
    };
  }

  return {
    name: "UnknownError",
    message: "Невідома технічна помилка виконання eval-кейсу.",
  };
}

export function sanitizeErrorMessage(message: string): string {
  const firstLine = message.split(/\r?\n/u, 1)[0] ?? "";
  return firstLine
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/giu, "[REDACTED]")
    .replace(/OPENROUTER_API_KEY\s*=\s*\S+/giu, "[REDACTED]")
    .replace(/\bauthorization\s*[:=]\s*(?:bearer\s+)?[^,\s}"']+/giu, "[REDACTED]")
    .replace(/\b(?:api[_-]?key|token|secret)\s*[:=]\s*["']?[^,\s}"']+/giu, "[REDACTED]")
    .slice(0, 500);
}
