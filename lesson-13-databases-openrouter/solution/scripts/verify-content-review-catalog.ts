import { DEFAULT_OPENROUTER_MODEL } from "../src/config/openrouter.js";
import { loadRepositoryEnvFile } from "../src/config/env.js";
import { REPORT_MODEL_SOURCE } from "../src/runtime.js";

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
const CANONICAL_MODEL = "~deepseek/deepseek-v4-flash-latest";

interface OpenRouterCatalogModel {
  id: string;
  alias_target?: {
    name?: string;
    slug?: string;
  } | null;
  context_length?: number | null;
  expiration_date?: string | null;
  pricing?: {
    prompt?: string;
    completion?: string;
    input_cache_read?: string;
  };
  architecture?: {
    input_modalities?: string[];
    output_modalities?: string[];
  };
  supported_parameters?: string[];
  top_provider?: {
    context_length?: number | null;
    max_completion_tokens?: number | null;
  };
}

interface OpenRouterCatalogResponse {
  data?: OpenRouterCatalogModel[];
}

interface ModelCatalogResult {
  checkedAt: string;
  model: string;
  aliasTarget: string | null;
  promptPricePerToken: number | null;
  completionPricePerToken: number | null;
  cacheReadPricePerToken: number | null;
  textInput: boolean;
  textOutput: boolean;
  missingParameters: string[];
  contextLength: number | null;
  maxCompletionTokens: number | null;
  expirationDate: string | null;
  passed: boolean;
}

export async function verifyModelCatalog(
  model: string,
  fetchImplementation: typeof fetch = fetch,
): Promise<ModelCatalogResult> {
  const response = await fetchImplementation(MODELS_API_URL, {
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(`OpenRouter Models API повернув HTTP ${response.status}.`);
  }

  const payload = (await response.json()) as OpenRouterCatalogResponse;
  const entry = payload.data?.find((candidate) => candidate.id === model);

  if (entry === undefined) {
    throw new Error(`Модель ${model} відсутня в актуальному OpenRouter catalog.`);
  }

  const parameters = new Set(entry.supported_parameters ?? []);
  const missingParameters: string[] = REQUIRED_PARAMETERS.filter(
    (parameter) => !parameters.has(parameter),
  );
  if (!COMPLETION_TOKEN_PARAMETERS.some((parameter) => parameters.has(parameter))) {
    missingParameters.push("max_completion_tokens (or legacy max_tokens)");
  }
  const promptPricePerToken = parseCatalogPrice(entry.pricing?.prompt);
  const completionPricePerToken = parseCatalogPrice(entry.pricing?.completion);
  const cacheReadPricePerToken = parseCatalogPrice(entry.pricing?.input_cache_read);
  const textInput = entry.architecture?.input_modalities?.includes("text") === true;
  const textOutput = entry.architecture?.output_modalities?.includes("text") === true;
  const expirationDate = entry.expiration_date ?? null;
  const notExpired = expirationDate === null || new Date(expirationDate).getTime() > Date.now();
  const aliasTarget = entry.alias_target?.slug ?? null;
  const canonicalAliasIsValid =
    model !== CANONICAL_MODEL ||
    (aliasTarget !== null && aliasTarget.startsWith("deepseek/deepseek-v4-flash-"));

  return {
    checkedAt: new Date().toISOString(),
    model,
    aliasTarget,
    promptPricePerToken,
    completionPricePerToken,
    cacheReadPricePerToken,
    textInput,
    textOutput,
    missingParameters,
    contextLength: entry.context_length ?? null,
    maxCompletionTokens: entry.top_provider?.max_completion_tokens ?? null,
    expirationDate,
    passed:
      promptPricePerToken !== null &&
      completionPricePerToken !== null &&
      textInput &&
      textOutput &&
      missingParameters.length === 0 &&
      notExpired &&
      canonicalAliasIsValid,
  };
}

function parseCatalogPrice(value: string | undefined): number | null {
  if (typeof value !== "string" || value.trim() === "") {
    return null;
  }

  const price = Number(value);
  return Number.isFinite(price) && price >= 0 ? price : null;
}

function resolveCatalogModel(source: Readonly<Record<string, unknown>>): string {
  return readOptionalModel(source.OPENROUTER_MODEL) ?? DEFAULT_OPENROUTER_MODEL;
}

function readOptionalModel(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

loadRepositoryEnvFile();

const configuredModel = resolveCatalogModel(process.env);
const results: ModelCatalogResult[] = [];

for (const model of [configuredModel]) {
  results.push(await verifyModelCatalog(model));
}

console.log(
  JSON.stringify(
    {
      modelSource: REPORT_MODEL_SOURCE,
      model: results[0],
      verificationScope: "PUBLIC_MODEL_METADATA",
      responsesApi: {
        status: "REQUIRES_SEPARATE_OFFICIAL_DOCUMENTATION_CHECK",
      },
    },
    null,
    2,
  ),
);
const passed = configuredModel === CANONICAL_MODEL && results.every((result) => result.passed);
console.log(`${passed ? "PASS" : "FAIL"} OpenRouter LangGraph catalog contract`);

if (!passed) {
  process.exitCode = 1;
}
