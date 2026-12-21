import type OpenAI from "openai";
import { DEFAULT_REASONING_EFFORT, type ReasoningEffort } from "../config/openrouter.js";
import type { DraftGenerator, DraftGeneratorInput } from "./content-review-graph.js";

export interface OpenRouterDraftGeneratorUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface OpenRouterDraftGeneratorObservation {
  requestedModel: string;
  responseModel: string;
  usage: OpenRouterDraftGeneratorUsage | null;
  latencyMs: number;
}

export interface OpenRouterDraftGeneratorOptions {
  modelName: string;
  maxOutputTokens: number;
  reasoningEffort?: ReasoningEffort;
  onResponse?: (observation: OpenRouterDraftGeneratorObservation) => void;
}

type OpenRouterResponseRequest = Omit<
  OpenAI.Responses.ResponseCreateParamsNonStreaming,
  "reasoning" | "tools" | "models"
> & {
  provider?: { require_parameters: true };
  reasoning?: { effort: ReasoningEffort; exclude: true };
};

export class OpenRouterDraftGenerator implements DraftGenerator {
  public constructor(
    private readonly client: OpenAI,
    private readonly options: OpenRouterDraftGeneratorOptions,
  ) {
    validateOptions(options);
  }

  public async generate(input: DraftGeneratorInput, signal?: AbortSignal): Promise<string> {
    const revisionContext =
      input.feedback === "" ? "Це перша версія тексту." : `Попереднє зауваження: ${input.feedback}`;

    const request: OpenRouterResponseRequest = {
      model: this.options.modelName,
      instructions: [
        "Роль: автор короткого рекламного тексту українською мовою.",
        "Повернути лише готовий текст без пояснень і службових позначок.",
        "Не вигадувати ціни, дати або умови, яких немає у вхідних даних.",
      ].join(" "),
      input: [`Тема: ${input.topic}`, `Номер спроби: ${input.attempt}`, revisionContext].join("\n"),
      max_output_tokens: this.options.maxOutputTokens,
      store: false,
      provider: { require_parameters: true },
      reasoning: {
        effort: this.options.reasoningEffort ?? DEFAULT_REASONING_EFFORT,
        exclude: true,
      },
    };

    const startedAt = Date.now();
    const requestOptions = {
      ...(signal === undefined ? {} : { signal }),
      headers: { "X-OpenRouter-Metadata": "enabled" },
    };

    const response = await this.client.responses.create(
      request as OpenAI.Responses.ResponseCreateParamsNonStreaming,
      requestOptions,
    );

    const latencyMs = Date.now() - startedAt;

    this.options.onResponse?.({
      requestedModel: this.options.modelName,
      responseModel: response.model || this.options.modelName,
      usage: response.usage
        ? {
            inputTokens: response.usage.input_tokens,
            outputTokens: response.usage.output_tokens,
            totalTokens: response.usage.total_tokens,
          }
        : null,
      latencyMs,
    });

    if (response.status === "failed") {
      throw new Error(
        `OpenRouter не завершив генерацію чернетки: ${response.error?.code ?? "unknown"}.`,
      );
    }

    if (response.status === "incomplete") {
      throw new Error(
        `OpenRouter повернув незавершену чернетку: ${response.incomplete_details?.reason ?? "unknown"}.`,
      );
    }

    if (response.status !== "completed") {
      throw new Error(`OpenRouter повернув неочікуваний статус чернетки: ${response.status}.`);
    }

    const refusal = response.output
      .filter((item) => item.type === "message")
      .flatMap((item) => item.content)
      .find((item) => item.type === "refusal");

    if (refusal !== undefined) {
      throw new Error("OpenRouter відхилив запит на генерацію чернетки.");
    }

    const draft = (response.output_text ?? "").trim();

    if (draft === "") {
      throw new Error("OpenRouter повернув порожню чернетку.");
    }

    return draft;
  }
}

function validateOptions(options: OpenRouterDraftGeneratorOptions): void {
  if (options.modelName.trim() === "") {
    throw new Error("OpenRouterDraftGenerator потребує налаштований modelName.");
  }

  if (!Number.isInteger(options.maxOutputTokens) || options.maxOutputTokens < 1) {
    throw new RangeError("maxOutputTokens має бути додатним цілим числом.");
  }
}
