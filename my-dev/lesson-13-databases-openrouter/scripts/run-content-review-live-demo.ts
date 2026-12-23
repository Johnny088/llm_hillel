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
    runtime = await createLesson10OpenRouterRuntime(environment, {
      durableAgentCheckpoints: true,
    });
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
