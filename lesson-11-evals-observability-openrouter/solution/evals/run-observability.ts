import OpenAI from "openai";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvironment, loadRepositoryEnvFile } from "../src/config/env.js";
import { OpenRouterDraftGenerator } from "../src/services/openrouter-draft-generator.js";
import { contentReviewEvalDataset } from "./observability-cases.js";
import { ContentReviewEvalAdapter, type EvalConfiguration } from "../src/agent-adapter.js";
import {
  evaluateSuccessRateGate,
  runEvaluation,
  sanitizeErrorMessage,
  type EvalRunReport,
} from "../src/evaluator.js";
import { parseEvalSettings } from "../src/eval-settings.js";
import { OpenRouterQualityJudge } from "../src/judge.js";
import { createOfflineGenerator, RecordedQualityJudge } from "../src/offline-fixtures.js";
import {
  createObservedOpenRouterClient,
  type OpenRouterRoutingConfig,
} from "../src/observed-openrouter-client.js";
import { printComparisonReport } from "../src/report.js";
import {
  FAST_PROMPT_CACHE_KEY,
  FAST_PROVIDER_SORT,
  JUDGE_PROMPT_CACHE_KEY,
  JUDGE_PROVIDER_SORT,
  MAIN_PROMPT_CACHE_KEY,
  MAIN_PROVIDER_SORT,
  resolveEvaluationModels,
} from "../src/model-contract.js";

async function runOffline(): Promise<EvalRunReport[]> {
  const reports: EvalRunReport[] = [];
  for (const configuration of [
    {
      id: "fast",
      model: "offline-fixture",
      providerSort: FAST_PROVIDER_SORT,
      promptCacheKey: FAST_PROMPT_CACHE_KEY,
    },
    {
      id: "main",
      model: "offline-fixture",
      providerSort: MAIN_PROVIDER_SORT,
      promptCacheKey: MAIN_PROMPT_CACHE_KEY,
    },
  ] satisfies EvalConfiguration[]) {
    reports.push(
      await runEvaluation({
        adapter: new ContentReviewEvalAdapter(createOfflineGenerator),
        configuration,
        dataset: contentReviewEvalDataset,
        judge: new RecordedQualityJudge(),
        mode: "offline-fixture",
        maxCostUsd: 0.5,
      }),
    );
  }
  return reports;
}

async function runLive(): Promise<{ reports: EvalRunReport[]; minimumSuccessRate: number }> {
  loadRepositoryEnvFile();
  const environment = loadEnvironment(process.env);
  const settings = parseEvalSettings(process.env);
  const configurations = resolveEvaluationModels(environment);
  const client = new OpenAI({
    apiKey: environment.OPENROUTER_API_KEY,
    baseURL: environment.OPENROUTER_BASE_URL,
    timeout: environment.OPENROUTER_TIMEOUT_MS,
    maxRetries: 0,
    defaultHeaders: {
      "HTTP-Referer": environment.OPENROUTER_HTTP_REFERER,
      "X-Title": environment.OPENROUTER_APP_TITLE,
    },
  });
  const adapter = new ContentReviewEvalAdapter(({ configuration, onObservation }) => {
    const routing: OpenRouterRoutingConfig | undefined =
      configuration.providerSort !== undefined && configuration.promptCacheKey !== undefined
        ? {
            providerSort: configuration.providerSort as "price" | "throughput",
            promptCacheKey: configuration.promptCacheKey,
          }
        : undefined;
    const observed = createObservedOpenRouterClient(
      client,
      "agent",
      onObservation,
      undefined,
      routing,
    );
    return new OpenRouterDraftGenerator(observed, {
      modelName: configuration.model,
      maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
      reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
    });
  });
  const judge = new OpenRouterQualityJudge(client, {
    modelName: configurations[0].model,
    maxOutputTokens: settings.EVAL_JUDGE_MAX_OUTPUT_TOKENS,
    reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
    providerSort: JUDGE_PROVIDER_SORT,
    promptCacheKey: JUDGE_PROMPT_CACHE_KEY,
  });
  const reports: EvalRunReport[] = [];
  for (const configuration of configurations) {
    reports.push(
      await runEvaluation({
        adapter,
        configuration,
        dataset: contentReviewEvalDataset,
        judge,
        mode: "live",
        maxCostUsd: settings.EVAL_MAX_COST_USD,
      }),
    );
  }
  return { reports, minimumSuccessRate: settings.EVAL_MIN_SUCCESS_RATE };
}

async function main(): Promise<void> {
  const offline = process.argv.includes("--offline");
  const live = process.argv.includes("--live");
  if (offline === live)
    throw new Error("Потрібно явно вибрати рівно один режим: --live або --offline.");
  if (offline) {
    const reports = await runOffline();
    printComparisonReport(reports);
    if (reports.some((report) => report.summary.passed !== report.summary.totalCases))
      process.exitCode = 1;
    return;
  }
  const { reports, minimumSuccessRate } = await runLive();
  printComparisonReport(reports);
  const successRateGate = evaluateSuccessRateGate(reports, minimumSuccessRate);
  console.log(
    `Success-rate gate: ${successRateGate.strategy}; ` +
      `observed=${(successRateGate.observedSuccessRate * 100).toFixed(1)}%; ` +
      `minimum=${(successRateGate.minimumSuccessRate * 100).toFixed(1)}%; ` +
      `${successRateGate.passed ? "PASS" : "FAIL"}.`,
  );
  if (
    reports.some(
      (report) =>
        report.summary.errored > 0 ||
        report.summary.budgetExceeded !== false ||
        !report.summary.observations.usageComplete ||
        !report.summary.cost.costComplete,
    ) ||
    !successRateGate.passed
  )
    process.exitCode = 1;
}
if (
  process.argv[1] !== undefined &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])
) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Невідома помилка eval runner.";
    console.error(`Lesson 11 OpenRouter eval failed: ${sanitizeErrorMessage(message)}`);
    process.exitCode = 1;
  });
}
