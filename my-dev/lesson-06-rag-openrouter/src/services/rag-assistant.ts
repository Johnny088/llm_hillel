import type {
  PreparedDocumentChunk,
  PreparedIndex,
  QueryEmbedding,
} from "../../data/prepared-index.js";
import type { ConversationMessageRequest } from "../schemas/conversation-request.js";
import type { ConversationRunResult, ConversationService } from "./conversation-manager.js";

// Тимчасовий локальний контракт до створення Zod schema на кроці 7.
export type RagRequest =
  | { mode: "session"; sessionId: string; question: string }
  | { mode: "conversation"; conversationId?: string; question: string };

export const TOP_K = 3;
export const SIMILARITY_THRESHOLD = 0.65;
export const REFUSAL_MESSAGE = "У базі знань немає достатньо релевантної інформації для відповіді.";

export interface QueryEmbeddingClient {
  embed(input: string): Promise<QueryEmbedding>;
}

export interface RetrievedChunk extends PreparedDocumentChunk {
  score: number;
}

export interface RetrievalResult {
  matches: RetrievedChunk[];
  threshold: number;
  topK: number;
  candidateCount: number;
}

export function cosineSimilarity(
  left: ReadonlyArray<number>,
  right: ReadonlyArray<number>,
): number {
  if (left.length === 0 || right.length === 0) {
    throw new RangeError("Embedding vectors не можуть бути порожніми.");
  }
  if (left.length !== right.length) {
    throw new RangeError(`Embedding dimensions mismatch: ${left.length} !== ${right.length}.`);
  }

  let dotProduct = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) {
      throw new TypeError("Embedding містить невалідний компонент.");
    }
    dotProduct += a * b;
    leftNorm += a ** 2;
    rightNorm += b ** 2;
  }
  if (leftNorm === 0 || rightNorm === 0) return 0;
  return dotProduct / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

/////////////////////////////////////////////////////////////////////////////////////////////////////////////

export class Retriever {
  private readonly threshold: number;
  private readonly topK: number;

  public constructor(
    private readonly index: Readonly<PreparedIndex>,
    private readonly encoder: QueryEmbeddingClient,
    options: { threshold?: number; topK?: number } = {},
  ) {
    this.threshold = options.threshold ?? SIMILARITY_THRESHOLD;
    this.topK = options.topK ?? TOP_K;
    validateIndex(index);
    if (!Number.isFinite(this.threshold) || this.threshold < -1 || this.threshold > 1) {
      throw new RangeError("threshold має бути в діапазоні від -1 до 1.");
    }
    if (!Number.isInteger(this.topK) || this.topK < 1) {
      throw new RangeError("topK має бути додатним цілим числом.");
    }
  }

  public async retrieve(question: string): Promise<RetrievalResult> {
    const query = await this.encoder.embed(question);
    if (query.model !== this.index.embeddingModel) {
      throw new Error("Embedding model mismatch.");
    }
    if (query.embedding.length !== this.index.dimensions) {
      throw new Error("Embedding dimensions mismatch.");
    }

    const matches = this.index.chunks
      .map((chunk) => ({ ...chunk, score: cosineSimilarity(query.embedding, chunk.embedding) }))
      .filter((chunk) => chunk.score >= this.threshold)
      .sort((left, right) => right.score - left.score)
      .slice(0, this.topK);
    return {
      matches,
      threshold: this.threshold,
      topK: this.topK,
      candidateCount: this.index.chunks.length,
    };
  }
}

function validateIndex(index: Readonly<PreparedIndex>): void {
  if (!Number.isInteger(index.dimensions) || index.dimensions < 1) {
    throw new RangeError("Index dimensions має бути додатним цілим числом.");
  }
  if (index.embeddingModel.trim() === "" || index.chunks.length === 0) {
    throw new Error("Index має містити model id і хоча б один chunk.");
  }
  const ids = new Set<string>();
  for (const chunk of index.chunks) {
    if (ids.has(chunk.chunkId)) throw new Error(`Дубльований chunkId: ${chunk.chunkId}`);
    ids.add(chunk.chunkId);
    if (
      chunk.chunkId.trim() === "" ||
      chunk.text.trim() === "" ||
      chunk.source.trim() === "" ||
      chunk.embedding.length !== index.dimensions
    ) {
      throw new Error(`Некоректний chunk: ${chunk.chunkId}`);
    }
    cosineSimilarity(chunk.embedding, chunk.embedding);
  }
}
