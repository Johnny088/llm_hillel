import {
  LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS,
  LESSON13_OFFLINE_EMBEDDING_MODEL,
} from "../catalog-contracts.js";
import type { EmbeddingProvider } from "../catalog-embeddings.js";

export type DeterministicEmbeddingTopic = "winter" | "rain" | "code" | "audio" | "other";

const topicIndex: Readonly<Record<DeterministicEmbeddingTopic, number>> = {
  winter: 0,
  rain: 1,
  code: 2,
  audio: 3,
  other: 4,
};

export function deterministicVector(
  topic: DeterministicEmbeddingTopic,
  secondaryTopic?: DeterministicEmbeddingTopic,
): number[] {
  const vector = Array<number>(LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS).fill(0);
  vector[topicIndex[topic]] = 1;
  if (secondaryTopic !== undefined) vector[topicIndex[secondaryTopic]] = 0.25;
  return vector;
}

/** Offline test double. It never constructs an SDK client or performs I/O. */
export class DeterministicEmbeddingProvider implements EmbeddingProvider {
  public readonly model = LESSON13_OFFLINE_EMBEDDING_MODEL;

  public async embed(input: string): Promise<number[]> {
    const normalized = input.trim().toLocaleLowerCase("uk-UA");
    if (normalized === "") throw new RangeError("Текст для embedding не може бути порожнім.");
    if (/зим|холод|куртк/iu.test(normalized)) return deterministicVector("winter");
    if (/дощ|водостій|дощовик/iu.test(normalized)) return deterministicVector("rain", "winter");
    if (/код|книг|розроб/iu.test(normalized)) return deterministicVector("code");
    if (/навуш|музик|аудіо/iu.test(normalized)) return deterministicVector("audio");
    return deterministicVector("other");
  }
}
