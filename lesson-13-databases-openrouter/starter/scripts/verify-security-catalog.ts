import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CANONICAL_MODEL, REPORT_MODEL_SOURCE } from "../src/model-contract.js";

const MODELS_API_URL = "https://openrouter.ai/api/v1/models";
const REQUIRED_PARAMETERS = [
  "tools",
  "tool_choice",
  "reasoning",
  "response_format",
  "structured_outputs",
] as const;
interface CatalogModel {
  id: string;
  alias_target?: { slug?: string } | null;
  context_length?: number | null;
  pricing?: { prompt?: string; completion?: string };
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
  supported_parameters?: string[];
  top_provider?: { max_completion_tokens?: number | null };
}

export async function verifyModelCatalog(fetchImplementation: typeof fetch = fetch) {
  const response = await fetchImplementation(MODELS_API_URL, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`OpenRouter Models API повернув HTTP ${response.status}.`);
  const payload = (await response.json()) as { data?: CatalogModel[] };
  const entry = payload.data?.find((candidate) => candidate.id === CANONICAL_MODEL);
  if (!entry) throw new Error(`Модель ${CANONICAL_MODEL} відсутня в OpenRouter catalog.`);
  const parameters = new Set(entry.supported_parameters ?? []);
  const missingParameters = REQUIRED_PARAMETERS.filter((parameter) => !parameters.has(parameter));
  const prompt = parsePrice(entry.pricing?.prompt);
  const completion = parsePrice(entry.pricing?.completion);
  const result = {
    checkedAt: new Date().toISOString(),
    model: CANONICAL_MODEL,
    aliasTarget: entry.alias_target?.slug ?? null,
    resolvedRevision: null as string | null,
    promptPricePerToken: prompt,
    completionPricePerToken: completion,
    inputPricePerMillionUsd: prompt === null ? null : prompt * 1_000_000,
    outputPricePerMillionUsd: completion === null ? null : completion * 1_000_000,
    contextLength: entry.context_length ?? null,
    maxCompletionTokens: entry.top_provider?.max_completion_tokens ?? null,
    textInput: entry.architecture?.input_modalities?.includes("text") === true,
    textOutput: entry.architecture?.output_modalities?.includes("text") === true,
    missingParameters,
    passed:
      entry.architecture?.input_modalities?.includes("text") === true &&
      entry.architecture?.output_modalities?.includes("text") === true &&
      prompt !== null &&
      completion !== null &&
      typeof entry.context_length === "number" &&
      Number.isFinite(entry.context_length) &&
      entry.context_length > 0 &&
      typeof entry.top_provider?.max_completion_tokens === "number" &&
      Number.isFinite(entry.top_provider.max_completion_tokens) &&
      entry.top_provider.max_completion_tokens > 0 &&
      missingParameters.length === 0,
  };
  return result;
}

function parsePrice(value: string | undefined): number | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

if (
  process.argv[1] !== undefined &&
  new URL(import.meta.url).pathname === pathToFileURL(resolve(process.argv[1])).pathname
) {
  try {
    const result = await verifyModelCatalog();
    console.log(JSON.stringify({ modelSource: REPORT_MODEL_SOURCE, result }, null, 2));
    console.log(`${result.passed ? "PASS" : "FAIL"} Lesson 12 OpenRouter catalog contract`);
    if (!result.passed) process.exitCode = 1;
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : "Catalog verification failed.");
    process.exitCode = 1;
  }
}
