import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadEnvironment, loadRepositoryEnvFile } from "../src/config/env.js";
import { loadAgentModelConfiguration } from "../src/config/agent-model.js";
import type { CourseKnowledgeToolMetadata } from "../src/tools/course-knowledge.js";
import type { OpenRouterModelTurnMetadata } from "../src/services/agent-loop.js";
import { createLesson07OpenRouterRuntime, type Lesson07OpenRouterRuntime } from "../src/runtime.js";

loadRepositoryEnvFile();

const environment = loadEnvironment(process.env);
const temporaryDirectory = await mkdtemp(join(tmpdir(), "lesson-07-openrouter-live-"));
const modelTurns: OpenRouterModelTurnMetadata[] = [];
let runtime: Lesson07OpenRouterRuntime | undefined;

try {
  runtime = await createLesson07OpenRouterRuntime(environment, {
    userFactsPath: join(temporaryDirectory, "user-memory.json"),
    conversationHistoryPath: join(temporaryDirectory, "conversation-history.json"),
    agentModelConfiguration: loadAgentModelConfiguration(process.env),
    onModelTurn: (metadata) => modelTurns.push(metadata),
  });

  const prompt = "Який дедлайн домашнього завдання? Знайди факт у базі знань курсу.";
  const result = await runtime.dependencies.agentLoop?.run(prompt);

  if (result === undefined) {
    throw new Error("Agent Loop runtime не налаштовано.");
  }

  const knowledgeArtifact = result.artifacts.find(
    (artifact) => artifact.toolName === "search_course_knowledge",
  );
  const metadata = knowledgeArtifact?.metadata as CourseKnowledgeToolMetadata | undefined;
  const semanticSuccess =
    result.stopReason === "task_completed" &&
    result.metrics.toolCallCount >= 1 &&
    result.metrics.toolExecutionAttemptCount >= 1 &&
    (metadata?.citations.length ?? 0) > 0 &&
    /\[C\d+\]/u.test(result.text) &&
    /(сем|сім|7)/iu.test(result.text) &&
    modelTurns.length > 0 &&
    modelTurns.every(
      (turn) =>
        turn.requestedModel === runtime?.agentModelConfiguration.model &&
        turn.resolvedModel.trim() !== "",
    );

  printLiveEvidence(
    runtime.agentModelConfiguration.model,
    prompt,
    environment.OPENROUTER_MAX_OUTPUT_TOKENS,
    modelTurns,
    result.text,
    result.metrics.tokenUsage,
    result.metrics.durationMs,
  );
  console.log(`Stop reason: ${result.stopReason}`);
  console.log(
    `Calls: model=${result.metrics.modelCallCount}, tool=${result.metrics.toolCallCount}, ` +
      `executionAttempts=${result.metrics.toolExecutionAttemptCount}`,
  );
  console.log(`${semanticSuccess ? "PASS" : "FAIL"} Lesson 07 OpenRouter live Agent Loop`);

  if (!semanticSuccess) {
    process.exitCode = 1;
  }
} finally {
  await runtime?.close();
  await rm(temporaryDirectory, { recursive: true, force: true });
}

function printLiveEvidence(
  configuredModel: string,
  prompt: string,
  maxOutputTokens: number,
  turns: readonly OpenRouterModelTurnMetadata[],
  text: string,
  usage: { inputTokens: number; outputTokens: number; totalTokens: number },
  durationMs: number,
): void {
  const resolvedModels = [...new Set(turns.map((turn) => turn.resolvedModel))];
  const providerCosts = turns.map((turn) => turn.providerReportedCostUsd);
  const actualCostUsd = providerCosts.every((cost) => cost !== null)
    ? providerCosts.reduce<number>((sum, cost) => sum + (cost ?? 0), 0)
    : null;

  console.log(`Configured model: ${configuredModel}`);
  console.log(`Actual resolved model(s): ${JSON.stringify(resolvedModels)}`);
  console.log("Redacted OpenRouter input:");
  console.log(
    JSON.stringify(
      {
        endpoint: "/api/v1/responses",
        model: configuredModel,
        instructions: "[Agent Loop instructions omitted]",
        input: [{ role: "user", content: `[synthetic text, ${prompt.length} characters]` }],
        tools: ["search_course_knowledge"],
        parallel_tool_calls: false,
        max_output_tokens: maxOutputTokens,
        store: false,
      },
      null,
      2,
    ),
  );
  console.log(`Actual response: ${text}`);
  console.log(
    `Tokens: input=${usage.inputTokens}, output=${usage.outputTokens}, total=${usage.totalTokens}`,
  );
  console.log(
    `Latency: total=${durationMs}ms, providerTurns=${JSON.stringify(
      turns.map((turn) => turn.latencyMs),
    )}ms; TTFT=unavailable (non-streaming)`,
  );
  console.log(`Actual provider-reported cost USD: ${actualCostUsd ?? "unavailable"}`);
  console.log(`Estimated cost USD: ${configuredModel.endsWith(":free") ? "0" : "unavailable"}`);
}
