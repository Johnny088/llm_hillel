import { describe, expect, it } from "vitest";
import { preparedIndex, PreparedIndexQueryEmbedder } from "../data/prepared-index.js";
import {
  cosineSimilarity,
  Retriever,
  SIMILARITY_THRESHOLD,
} from "../src/services/rag-assistant.js";

describe("cosineSimilarity", () => {
  it("повертає 1 для співнапрямлених векторів", () => {
    expect(cosineSimilarity([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
  });

  it("повертає 0 для ортогональних і нульових векторів", () => {
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
    expect(cosineSimilarity([0, 0], [1, 0])).toBe(0);
  });

  it("відхиляє порожні, різновимірні та нечислові вектори", () => {
    expect(() => cosineSimilarity([], [])).toThrow("не можуть бути порожніми");
    expect(() => cosineSimilarity([1], [1, 0])).toThrow("dimensions mismatch");
    expect(() => cosineSimilarity([Number.NaN], [1])).toThrow("невалідний компонент");
  });
});

describe("Retriever", () => {
  it("повертає релевантний чанк із citation metadata", async () => {
    const retriever = new Retriever(preparedIndex, new PreparedIndexQueryEmbedder());

    const result = await retriever.retrieve("Який дедлайн домашнього завдання?");

    expect(result.threshold).toBe(SIMILARITY_THRESHOLD);
    expect(result.matches[0]).toMatchObject({
      chunkId: "course-handbook-homework",
      source: "course-handbook.md",
      score: 1,
    });
  });

  it("застосовує threshold до top-K і повертає порожній контекст для нерелевантного запиту", async () => {
    const retriever = new Retriever(preparedIndex, new PreparedIndexQueryEmbedder(), {
      topK: 2,
    });
    const cappedRetriever = new Retriever(preparedIndex, new PreparedIndexQueryEmbedder(), {
      threshold: -1,
      topK: 2,
    });

    const result = await retriever.retrieve("Яка температура на Марсі?");
    const cappedResult = await cappedRetriever.retrieve("Яка температура на Марсі?");

    expect(result.matches).toEqual([]);
    expect(result.topK).toBe(2);
    expect(result.candidateCount).toBe(preparedIndex.chunks.length);
    expect(cappedResult.matches).toHaveLength(2);
  });

  it("повертає два чанки для запиту з двома підтриманими темами", async () => {
    const retriever = new Retriever(preparedIndex, new PreparedIndexQueryEmbedder());

    const result = await retriever.retrieve(
      "Коли проходять заняття та який дедлайн домашнього завдання?",
    );

    expect(result.matches.map((match) => match.chunkId)).toEqual([
      "course-handbook-schedule",
      "course-handbook-homework",
    ]);
    expect(result.matches.every((match) => match.score >= SIMILARITY_THRESHOLD)).toBe(true);
  });

  it("виявляє несумісну модель query embedding до обчислення схожості", async () => {
    const modelMismatchRetriever = new Retriever(preparedIndex, {
      embed: async () => ({
        model: "other-embedding-model",
        embedding: [1, 0, 0, 0, 0, 0],
      }),
    });
    const dimensionsMismatchRetriever = new Retriever(preparedIndex, {
      embed: async () => ({
        model: preparedIndex.embeddingModel,
        embedding: [1, 0],
      }),
    });

    await expect(modelMismatchRetriever.retrieve("Коли заняття?")).rejects.toThrow(
      "Embedding model mismatch",
    );
    await expect(dimensionsMismatchRetriever.retrieve("Коли заняття?")).rejects.toThrow(
      "Embedding dimensions mismatch",
    );
  });
});
