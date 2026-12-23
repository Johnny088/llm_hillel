import OpenAI from "openai";
import { z } from "zod";
import {
  LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS,
  LESSON13_EMBEDDING_MODEL,
  type CatalogEmbeddingModel,
} from "./catalog-contracts.js";

export const embeddingVectorSchema = z
  .array(z.number().finite())
  .length(LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS);

export interface EmbeddingProvider {
  readonly model: CatalogEmbeddingModel;
  embed(input: string): Promise<number[]>;
}

export interface OpenRouterEmbeddingProviderOptions {
  apiKey: string;
  baseURL: string;
  httpReferer: string;
  appTitle: string;
  model?: typeof LESSON13_EMBEDDING_MODEL;
  dimensions?: typeof LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS;
  timeoutMs?: number;
  maxRetries?: number;
}

/** OpenRouter's OpenAI-compatible embeddings endpoint. */
export class OpenRouterEmbeddingProvider implements EmbeddingProvider {
  public readonly model: typeof LESSON13_EMBEDDING_MODEL;
  private readonly dimensions: typeof LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS;
  private readonly client: OpenAI;

  public constructor(options: OpenRouterEmbeddingProviderOptions) {
    this.model = options.model ?? LESSON13_EMBEDDING_MODEL;
    this.dimensions = options.dimensions ?? LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS;
    this.client = new OpenAI({
      apiKey: options.apiKey,
      baseURL: options.baseURL,
      timeout: options.timeoutMs,
      maxRetries: options.maxRetries ?? 0,
      defaultHeaders: {
        "HTTP-Referer": options.httpReferer,
        "X-Title": options.appTitle,
      },
    });
  }

  public async embed(input: string): Promise<number[]> {
    const normalizedInput = input.trim();
    if (normalizedInput === "") {
      throw new RangeError("Текст для embedding не може бути порожнім.");
    }

    const response = await this.client.embeddings.create({
      model: this.model,
      input: normalizedInput,
      dimensions: this.dimensions,
      encoding_format: "float",
    });
    const embedding = response.data[0]?.embedding;

    if (embedding === undefined) {
      throw new Error("OpenRouter Embeddings API не повернув вектор.");
    }

    return embeddingVectorSchema.parse(embedding);
  }
}
