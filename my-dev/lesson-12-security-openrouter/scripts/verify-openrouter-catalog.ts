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
// Catalogs may keep the legacy capability label while requests use the current wire field.
const COMPLETION_TOKEN_PARAMETERS = ["max_completion_tokens", "max_tokens"] as const;
interface CatalogModel {
  id: string;
  alias_target?: { slug?: string } | null;
  context_length?: number | null;
  expiration_date?: string | null;
  pricing?: { prompt?: string; completion?: string; input_cache_read?: string };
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
  if (!entry)
    throw new Error(`Модель ${CANONICAL_MODEL} відсутня в актуальному OpenRouter catalog.`);
  const parameters = new Set(entry.supported_parameters ?? []);
  const missingParameters: string[] = REQUIRED_PARAMETERS.filter(
    (parameter) => !parameters.has(parameter),
  );
  if (!COMPLETION_TOKEN_PARAMETERS.some((parameter) => parameters.has(parameter))) {
    missingParameters.push("max_completion_tokens (or legacy max_tokens)");
  }
  const textInput = entry.architecture?.input_modalities?.includes("text") === true;
  const textOutput = entry.architecture?.output_modalities?.includes("text") === true;
  const promptPricePerToken = parsePrice(entry.pricing?.prompt);
  const completionPricePerToken = parsePrice(entry.pricing?.completion);
  const cacheReadPricePerToken = parsePrice(entry.pricing?.input_cache_read);
  const expirationDate = entry.expiration_date ?? null;
  const notExpired = expirationDate === null || new Date(expirationDate).getTime() > Date.now();
  const result = {
    checkedAt: new Date().toISOString(),
    model: CANONICAL_MODEL,
    aliasTarget: entry.alias_target?.slug ?? null,
    promptPricePerToken,
    completionPricePerToken,
    cacheReadPricePerToken,
    contextLength: entry.context_length ?? null,
    maxCompletionTokens: entry.top_provider?.max_completion_tokens ?? null,
    expirationDate,
    textInput,
    textOutput,
    missingParameters,
    passed:
      textInput &&
      textOutput &&
      promptPricePerToken !== null &&
      completionPricePerToken !== null &&
      cacheReadPricePerToken !== null &&
      missingParameters.length === 0 &&
      notExpired &&
      (entry.alias_target?.slug?.startsWith("deepseek/deepseek-v4-flash-") ?? false),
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
  const result = await verifyModelCatalog();
  console.log(
    JSON.stringify(
      {
        modelSource: REPORT_MODEL_SOURCE,
        result,
      },
      null,
      2,
    ),
  );
  console.log(`${result.passed ? "PASS" : "FAIL"} Lesson 11 OpenRouter catalog contract`);
  if (!result.passed) process.exitCode = 1;
}
