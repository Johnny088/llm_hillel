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
