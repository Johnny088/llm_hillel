import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadEnvironment, loadRepositoryEnvFile } from "./config/env.js";
import { loadAgentModelConfiguration } from "./config/agent-model.js";
import { createApp } from "./app.js";
import { createLesson07OpenRouterRuntime, type Lesson07OpenRouterRuntime } from "./runtime.js";
import type { AgentLoopResult, OpenRouterModelTurnMetadata } from "./services/agent-loop.js";
import type { CourseKnowledgeToolMetadata } from "./tools/course-knowledge.js";

loadRepositoryEnvFile();

const environment = loadEnvironment(process.env);
const temporaryDirectory = await mkdtemp(join(tmpdir(), "lesson-07-openrouter-demo-"));
const modelTurns: OpenRouterModelTurnMetadata[] = [];
let runtime: Lesson07OpenRouterRuntime | undefined;
let server: Server | undefined;

try {
  runtime = await createLesson07OpenRouterRuntime(environment, {
    userFactsPath: join(temporaryDirectory, "user-memory.json"),
    conversationHistoryPath: join(temporaryDirectory, "conversation-history.json"),
    agentModelConfiguration: loadAgentModelConfiguration(process.env),
    onModelTurn: (metadata) => modelTurns.push(metadata),
  });
  const app = createApp(runtime.dependencies);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const requestBody = {
    message: "Який дедлайн домашнього завдання? Знайди факт у базі знань курсу.",
  };

  console.log("=== Lesson 07 OpenRouter Agent Loop demo ===");
  console.log(`Route: POST ${baseUrl}/api/agent/loop`);
  console.log(`Local request body: ${JSON.stringify(requestBody)}`);
  console.log(`Configured model: ${runtime.agentModelConfiguration.model}`);
  console.log("Redacted OpenRouter input:");
  console.log(
    JSON.stringify(
      {
        endpoint: "/api/v1/responses",
        model: runtime.agentModelConfiguration.model,
        instructions: "[Agent Loop instructions omitted]",
        input: [
          {
            role: "user",
            content: `[synthetic text, ${requestBody.message.length} characters]`,
          },
        ],
        tools: ["search_course_knowledge"],
        parallel_tool_calls: false,
        max_output_tokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
        store: false,
      },
      null,
      2,
    ),
  );

  const healthResponse = await fetch(`${baseUrl}/health`);
  const response = await fetch(`${baseUrl}/api/agent/loop`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(requestBody),
  });
  const result = (await response.json()) as AgentLoopResult;
  const artifact = result.artifacts.find(
    (candidate) => candidate.toolName === "search_course_knowledge",
  );
  const knowledge = artifact?.metadata as CourseKnowledgeToolMetadata | undefined;
  const semanticSuccess =
    healthResponse.status === 200 &&
    response.status === 200 &&
    result.stopReason === "task_completed" &&
    result.metrics.toolCallCount >= 1 &&
    (knowledge?.citations.length ?? 0) > 0 &&
    /\[C\d+\]/u.test(result.text) &&
    /(сем|сім|7)/iu.test(result.text);
  const providerCosts = modelTurns.map((turn) => turn.providerReportedCostUsd);
  const actualCostUsd = providerCosts.every((cost) => cost !== null)
    ? providerCosts.reduce<number>((sum, cost) => sum + (cost ?? 0), 0)
    : null;

  console.log(
    `Actual resolved model(s): ${JSON.stringify([
      ...new Set(modelTurns.map((turn) => turn.resolvedModel)),
    ])}`,
  );
  console.log(`Actual response: ${result.text}`);
  console.log(
    `Tokens: input=${result.metrics.tokenUsage.inputTokens}, ` +
      `output=${result.metrics.tokenUsage.outputTokens}, ` +
      `total=${result.metrics.tokenUsage.totalTokens}`,
  );
  console.log(
    `Latency: total=${result.metrics.durationMs}ms, providerTurns=${JSON.stringify(
      modelTurns.map((turn) => turn.latencyMs),
    )}ms; TTFT=unavailable (non-streaming)`,
  );
  console.log(`Actual provider-reported cost USD: ${actualCostUsd ?? "unavailable"}`);
  console.log(
    `Estimated cost USD: ${runtime.agentModelConfiguration.model.endsWith(":free") ? "0" : "unavailable"}`,
  );
  console.log(
    `Calls: model=${result.metrics.modelCallCount}, tool=${result.metrics.toolCallCount}, ` +
      `executionAttempts=${result.metrics.toolExecutionAttemptCount}`,
  );
  console.log(`${semanticSuccess ? "PASS" : "FAIL"} Lesson 07 OpenRouter live HTTP demo`);

  if (!semanticSuccess) {
    process.exitCode = 1;
  }
} finally {
  if (server !== undefined) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  }
  await runtime?.close();
  await rm(temporaryDirectory, { recursive: true, force: true });
}
