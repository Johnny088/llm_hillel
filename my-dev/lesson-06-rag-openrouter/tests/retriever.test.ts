import { describe, expect, it } from "vitest";
import { cosineSimilarity, Retriever } from "../src/services/rag-assistant.js";
import { preparedIndex, PreparedIndexQueryEmbedder } from "../data/prepared-index.js";

describe("cosineSimilarity", () => {
  it("рахує cosine для однаково напрямлених та ортогональних векторів", () => {
    expect(cosineSimilarity([1, 2], [2, 4])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
  });

  it("повертає нуль для zero vector", () => {
    expect(cosineSimilarity([0, 0], [1, 0])).toBe(0);
  });

  it("відхиляє порожні, різнорозмірні та нечислові вектори", () => {
    expect(() => cosineSimilarity([], [])).toThrow(RangeError);
    expect(() => cosineSimilarity([1], [1, 2])).toThrow("dimensions mismatch");
    expect(() => cosineSimilarity([Number.NaN], [1])).toThrow(TypeError);
  });
});

describe("Retriever", () => {
  it("повертає релевантний chunk та дотримується top-K", async () => {
    const retriever = new Retriever(preparedIndex, new PreparedIndexQueryEmbedder(), { topK: 1 });
    const result = await retriever.retrieve("Який дедлайн домашнього завдання?");
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]?.chunkId).toBe("course-handbook-homework");
    expect(result.candidateCount).toBe(preparedIndex.chunks.length);
  });

  it("повертає порожній результат для нерелевантного запиту", async () => {
    const retriever = new Retriever(preparedIndex, new PreparedIndexQueryEmbedder());
    expect((await retriever.retrieve("Яка температура на Марсі?")).matches).toEqual([]);
  });

  it("повертає два matches для питання з двома темами", async () => {
    const retriever = new Retriever(preparedIndex, new PreparedIndexQueryEmbedder());
    const result = await retriever.retrieve(
      "Коли проходять заняття і який дедлайн домашнього завдання?",
    );
    expect(result.matches.map((chunk) => chunk.chunkId)).toEqual([
      "course-handbook-schedule",
      "course-handbook-homework",
    ]);
    expect(result.threshold).toBe(0.65);
  });

  it("відхиляє model і dimensions mismatch", async () => {
    const wrongModel = new Retriever(preparedIndex, {
      embed: async () => ({ model: "other", embedding: [1, 0, 0, 0, 0, 0] }),
    });
    const wrongDimensions = new Retriever(preparedIndex, {
      embed: async () => ({ model: preparedIndex.embeddingModel, embedding: [1, 0] }),
    });
    await expect(wrongModel.retrieve("question")).rejects.toThrow("model mismatch");
    await expect(wrongDimensions.retrieve("question")).rejects.toThrow("dimensions mismatch");
  });
});
