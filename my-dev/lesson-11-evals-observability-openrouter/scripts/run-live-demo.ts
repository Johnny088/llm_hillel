import OpenAI from "openai";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvironment, loadRepositoryEnvFile } from "../src/config/env.js";
import { OpenRouterDraftGenerator } from "../src/services/openrouter-draft-generator.js";
import { contentReviewEvalDataset } from "../evals/observability-cases.js";
import { ContentReviewEvalAdapter } from "../src/agent-adapter.js";
import { parseEvalSettings } from "../src/eval-settings.js";
import { evaluateCase, sanitizeErrorMessage } from "../src/evaluator.js";
import { OpenRouterQualityJudge } from "../src/judge.js";
import {
  createObservedOpenRouterClient,
  type OpenRouterRequestShape,
} from "../src/observed-openrouter-client.js";
import {
  JUDGE_PROMPT_CACHE_KEY,
  JUDGE_PROVIDER_SORT,
  resolveEvaluationModels,
} from "../src/model-contract.js";

export async function runLiveDemo(): Promise<boolean> {
  loadRepositoryEnvFile();
  const environment = loadEnvironment(process.env);
  const settings = parseEvalSettings(process.env);
  const datasetCase = contentReviewEvalDataset.find(
    (candidate) => candidate.id === "student-audience",
  );
  if (!datasetCase?.qualityRubric) throw new Error("Rubric case fixture не знайдено.");
  const evalCase = {
    ...datasetCase,
    topic:
      "Написати рівно одне коротке речення українською: «CodeCamp – навчальна подія для початківців, де діє знижка». Не додавати інших слів, чисел, дат, цін або гарантій.",
  };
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
  const [configuration] = resolveEvaluationModels(environment);
  if (configuration === undefined) throw new Error("Model configuration не знайдено.");
  const requestShapes: Array<{ kind: "agent" | "judge"; shape: OpenRouterRequestShape }> = [];
  const adapter = new ContentReviewEvalAdapter(
    ({ configuration: currentConfiguration, onObservation }) =>
      new OpenRouterDraftGenerator(
        createObservedOpenRouterClient(
          client,
          "agent",
          onObservation,
          (shape) => requestShapes.push({ kind: "agent", shape }),
          {
            providerSort: currentConfiguration.providerSort as "price" | "throughput",
            promptCacheKey: currentConfiguration.promptCacheKey ?? "",
          },
        ),
        {
          modelName: currentConfiguration.model,
          maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
          reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
        },
      ),
  );
  const judge = new OpenRouterQualityJudge(client, {
    modelName: configuration.model,
    maxOutputTokens: settings.EVAL_JUDGE_MAX_OUTPUT_TOKENS,
    reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
    providerSort: JUDGE_PROVIDER_SORT,
    promptCacheKey: JUDGE_PROMPT_CACHE_KEY,
    onRequest: (shape) => requestShapes.push({ kind: "judge", shape }),
  });
  const result = await evaluateCase({
    adapter,
    configuration,
    evalCase,
    judge,
  });
  const requestContractFailures: string[] = [];
  for (const { kind, shape } of requestShapes) {
    if (shape.providerSort === "unavailable" || !shape.hasPromptCacheKey) {
      requestContractFailures.push(
        `${kind} request missing routing: provider.sort=${shape.providerSort}, hasPromptCacheKey=${shape.hasPromptCacheKey}`,
      );
    }
    if (kind === "agent" && shape.providerSort !== configuration.providerSort) {
      requestContractFailures.push(
        `agent provider.sort mismatch: expected ${configuration.providerSort}, observed ${shape.providerSort}`,
      );
    }
    if (kind === "judge" && shape.providerSort !== JUDGE_PROVIDER_SORT) {
      requestContractFailures.push(
        `judge provider.sort mismatch: expected ${JUDGE_PROVIDER_SORT}, observed ${shape.providerSort}`,
      );
    }
  }
  // Жодне логування не виводить значення prompt_cache_key — лише факт наявності у shape.
  const contractFailures = requestContractFailures;
  const passed = result.status === "passed" && contractFailures.length === 0;
  console.log(
    `Local input: ${JSON.stringify({
      topic: evalCase.topic,
      maxAttempts: evalCase.maxAttempts,
      humanDecisions: evalCase.humanDecisions,
    })}`,
  );
  console.log(`Model source: ${configuration.source}`);
  console.log(`Requested model: ${configuration.model}`);
  console.log(
    `Requested routing: provider.sort=${configuration.providerSort}; prompt_cache_key=present (значення ключа не виводиться, sticky routing ізолює конфігурації, влучання в кеш не гарантоване)`,
  );
  console.log(
    `Judge routing: provider.sort=${JUDGE_PROVIDER_SORT}; prompt_cache_key=present (фіксована справедлива політика судді)`,
  );
  for (const [index, request] of requestShapes.entries()) {
    console.log(`Request shape ${index + 1} (${request.kind}): ${JSON.stringify(request.shape)}`);
  }
  if (contractFailures.length > 0) {
    console.log("Model contract failures:", contractFailures.join("; "));
  }
  console.log(`Case: ${evalCase.id}`);
  console.log(`Status: ${result.status}`);
  console.log(`Observed calls: ${result.modelObservations.length}`);
  console.log(`Latency ms: ${Math.round(result.totalLatencyMs)}`);
  console.log("TTFT: unavailable (non-streaming Responses calls)");
  if (result.error !== undefined) {
    console.log(`Safe error: ${result.error.name}: ${result.error.message}`);
  }
  for (const [index, observation] of result.modelObservations.entries()) {
    const usage = observation.usage;
    console.log(
      `Call ${index + 1}: ${JSON.stringify({
        kind: observation.kind,
        requestedModel: observation.requestedModel,
        resolvedModel: observation.responseModel,
        serviceTier: observation.serviceTier ?? "unavailable",
        latencyMs: Math.round(observation.latencyMs),
        inputTokens: usage?.input_tokens ?? "unavailable",
        outputTokens: usage?.output_tokens ?? "unavailable",
        cachedTokens: usage?.input_tokens_details?.cached_tokens ?? "unavailable",
        cacheWriteTokens: usage?.input_tokens_details?.cache_write_tokens ?? "unavailable",
        providerCostUsd: observation.providerReportedCostUsd ?? "unavailable",
      })}`,
    );
  }
  console.log(
    `Provider result: ${JSON.stringify({
      outcome: result.agentResult?.state.outcome ?? "unavailable",
      draft: result.agentResult?.state.draft ?? "unavailable",
      judgeScore: result.judgeResult?.score ?? "unavailable",
      judgeSummary: result.judgeResult?.summary ?? "unavailable",
    })}`,
  );
  console.log(`${passed ? "PASS" : "FAIL"} Lesson 11 OpenRouter live demo`);
  return passed;
}
async function main(): Promise<void> {
  const passed = await runLiveDemo();
  if (!passed) process.exitCode = 1;
}

if (
  process.argv[1] !== undefined &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])
) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Невідома помилка live demo.";
    console.error(`Lesson 11 live demo failed: ${sanitizeErrorMessage(message)}`);
    process.exitCode = 1;
  });
}
