import { once } from "node:events";
import type { Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import dotenv from "dotenv";
import { resolveModel } from "./config/models.js";
import { calculateCost } from "./config/pricing.js";
import type { UsageMetrics } from "./lib/metrics.js";
import { loadEnvironment } from "./config/env.js";
import type { Environment } from "./config/env.js";
import { preparedIndex, PreparedIndexQueryEmbedder } from "../data/prepared-index.js";
import { createLesson05Runtime } from "./runtime.js";
import type { Lesson05OpenRouterRuntime } from "./runtime.js";
import type { RagRunResult } from "./services/rag-assistant.js";
import { RagAssistant, REFUSAL_MESSAGE, Retriever } from "./services/rag-assistant.js";

dotenv.config({ quiet: true });

interface RagHttpResponse {
  status: number;
  body: RagRunResult | { error: { code: string; message?: string } };
}

const environment: Environment = loadEnvironment(process.env);
const temporaryDirectory = await mkdtemp(join(tmpdir(), "lesson-06-openrouter-demo-"));
let runtime: Lesson05OpenRouterRuntime | undefined;
let server: Server | undefined;

try {
  runtime = await createLesson05Runtime(environment, {
    userFactsPath: join(temporaryDirectory, "user-memory.json"),
    conversationHistoryPath: join(temporaryDirectory, "conversation-history.json"),
  });
  const retriever = new Retriever(preparedIndex, new PreparedIndexQueryEmbedder());
  const ragAssistant = new RagAssistant(retriever, runtime.conversationManager);
  const app = (await import("./app.js")).createApp({
    ...runtime.dependencies,
    ragAssistant,
  });

  server = app.listen(0);
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const primaryModel = resolveModel("main", environment);

  console.log("=== Lesson 06 OpenRouter RAG demo ===");
  console.log(`Тимчасовий сервер: ${baseUrl}`);

  const relevantQuestion = "Який дедлайн домашнього завдання?";
  const irrelevantQuestion = "Яка температура на Марсі сьогодні?";

  console.log("\n--- Крок 1. Grounded answer ---");
  console.log(`Маршрут: POST ${baseUrl}/api/agent/rag`);
  console.log(
    "Тіло локального запиту:",
    JSON.stringify(
      { mode: "session", sessionId: "demo-student", question: relevantQuestion },
      null,
      2,
    ),
  );
  console.log("Що йде в OpenRouter (без API-ключа):");
  console.log(
    JSON.stringify(
      {
        model: primaryModel,
        messages:
          "[system instructions RAG] + [RETRIEVED_CONTEXT_JSON з чанками індекса] + [питання]",
        tools: "вимкнено (enableUserFactTool=false)",
        max_completion_tokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
        temperature: 0,
        provider: { require_parameters: true },
        stream: false,
      },
      null,
      2,
    ),
  );

  const groundedResponse = await postRag(baseUrl, {
    mode: "session",
    sessionId: "demo-student",
    question: relevantQuestion,
  });
  const groundedBody = groundedResponse.body;

  if (
    groundedResponse.status !== 200 ||
    !("status" in groundedBody) ||
    groundedBody.status !== "success"
  ) {
    throw new Error(`Grounded answer не вдався: HTTP ${groundedResponse.status}`);
  }

  const cost = calculateCost(groundedBody.model, groundedBody.usage as UsageMetrics);

  console.log(`Фактичний model ID: ${groundedBody.model}`);
  console.log(`Відповідь: ${groundedBody.text}`);
  console.log(
    `Citations: ${groundedBody.citations.map((citation) => `${citation.label} (${citation.chunkId})`).join(", ")}`,
  );
  console.log(
    `Токени: input=${groundedBody.usage.inputTokens}, output=${groundedBody.usage.outputTokens}; ` +
      `час=${groundedBody.metrics.totalLatencyMs}ms; ` +
      `вартість=${cost.pricingAvailable ? `$${cost.estimatedCostUsd?.toFixed(6)}` : "unavailable"}`,
  );

  const groundedOk =
    groundedBody.citations.length > 0 &&
    /\[C\d+\]/u.test(groundedBody.text) &&
    /(сем|сім|7)/iu.test(groundedBody.text);

  console.log("\n--- Крок 2. Code-level refusal ---");
  console.log(
    "Тіло локального запиту:",
    JSON.stringify(
      { mode: "session", sessionId: "demo-refusal", question: irrelevantQuestion },
      null,
      2,
    ),
  );

  const refusalResponse = await postRag(baseUrl, {
    mode: "session",
    sessionId: "demo-refusal",
    question: irrelevantQuestion,
  });
  const refusalBody = refusalResponse.body;

  console.log(`HTTP ${refusalResponse.status}: ${JSON.stringify(refusalBody, null, 2)}`);
  console.log(`Очікуваний текст відмови: "${REFUSAL_MESSAGE}"`);

  const refusalOk =
    refusalResponse.status === 200 &&
    "status" in refusalBody &&
    refusalBody.status === "refused" &&
    refusalBody.reason === "no_relevant_context" &&
    refusalBody.text === REFUSAL_MESSAGE &&
    refusalBody.metrics.modelCallCount === 0;

  console.log("\n=== Результат демонстрації ===");
  console.log(`Крок 1 (grounded answer із citations): ${groundedOk ? "PASS" : "FAIL"}`);
  console.log(`Крок 2 (code-level refusal без виклику моделі): ${refusalOk ? "PASS" : "FAIL"}`);

  if (!groundedOk || !refusalOk) {
    throw new Error("Демонстрація не пройшла семантичну перевірку.");
  }

  console.log("PASS Lesson 06 OpenRouter RAG demo завершена успішно.");
} finally {
  if (server !== undefined) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server?.close(() => resolve());
    });
  }
  await runtime?.close();
  await rm(temporaryDirectory, { recursive: true, force: true });
}

async function postRag(baseUrl: string, body: unknown): Promise<RagHttpResponse> {
  const response = await fetch(`${baseUrl}/api/agent/rag`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  return {
    status: response.status,
    body: (await response.json()) as RagHttpResponse["body"],
  };
}
