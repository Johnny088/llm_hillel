import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import dotenv from "dotenv";
import { calculateCost } from "../src/config/pricing.js";
import { loadEnvironment } from "../src/config/env.js";
import { resolveModel } from "../src/config/models.js";
import type { UsageMetrics } from "../src/lib/metrics.js";
import { preparedIndex, PreparedIndexQueryEmbedder } from "../data/prepared-index.js";
import { createLesson05Runtime } from "../src/runtime.js";
import type { Lesson05OpenRouterRuntime } from "../src/runtime.js";
import { RagAssistant, REFUSAL_MESSAGE, Retriever } from "../src/services/rag-assistant.js";

dotenv.config({ quiet: true });

const environment = loadEnvironment(process.env);
const temporaryDirectory = await mkdtemp(join(tmpdir(), "lesson-06-openrouter-live-"));
let runtime: Lesson05OpenRouterRuntime | undefined;

try {
  runtime = await createLesson05Runtime(environment, {
    userFactsPath: join(temporaryDirectory, "user-memory.json"),
    conversationHistoryPath: join(temporaryDirectory, "conversation-history.json"),
  });
  const retriever = new Retriever(preparedIndex, new PreparedIndexQueryEmbedder());
  const assistant = new RagAssistant(retriever, runtime.conversationManager);
  const primaryModel = resolveModel("main", environment);

  console.log(`Primary model: ${primaryModel}`);

  const groundedAnswer = await assistant.answer({
    mode: "session",
    sessionId: "lesson-06-live",
    question: "Який дедлайн домашнього завдання?",
  });

  if (groundedAnswer.status !== "success") {
    throw new Error("Live RAG не повернув grounded answer для релевантного запиту.");
  }

  if (
    groundedAnswer.citations.length === 0 ||
    !/\[C\d+\]/u.test(groundedAnswer.text) ||
    !/(сем|сім|7)/iu.test(groundedAnswer.text)
  ) {
    throw new Error("Grounded answer не містить citation labels або очікуваного факту.");
  }

  const usedModelIsPrimary = groundedAnswer.model === primaryModel;
  const cost = calculateCost(groundedAnswer.model, groundedAnswer.usage as UsageMetrics);

  console.log(
    `PASS OpenRouter live grounded answer: model=${groundedAnswer.model}, ` +
      `route=${usedModelIsPrimary ? "configured" : "other"}, ` +
      `citations=${groundedAnswer.citations.map((citation) => citation.label).join(", ")}`,
  );
  console.log(
    `Tokens: input=${groundedAnswer.usage.inputTokens}, output=${groundedAnswer.usage.outputTokens}; ` +
      `latency=${groundedAnswer.metrics.totalLatencyMs}ms; ` +
      `cost=${cost.pricingAvailable ? `$${cost.estimatedCostUsd?.toFixed(6)}` : "unavailable"}`,
  );

  const refusal = await assistant.answer({
    mode: "session",
    sessionId: "lesson-06-live-refusal",
    question: "Яка температура на Марсі сьогодні?",
  });

  if (
    refusal.status !== "refused" ||
    refusal.reason !== "no_relevant_context" ||
    refusal.text !== REFUSAL_MESSAGE ||
    refusal.metrics.modelCallCount !== 0
  ) {
    throw new Error("Live code-level refusal не спрацював без generation-виклику.");
  }

  console.log(
    `PASS OpenRouter live code-level refusal: reason=${refusal.reason}, modelCalls=${refusal.metrics.modelCallCount}`,
  );
  console.log("Result: PASS lesson-06-openrouter live RAG verification");
} finally {
  await runtime?.close();
  await rm(temporaryDirectory, { recursive: true, force: true });
}
