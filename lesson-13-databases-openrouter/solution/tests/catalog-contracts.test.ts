import { describe, expect, it } from "vitest";
import {
  LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS,
  LESSON13_EMBEDDING_MODEL,
  LESSON13_OFFLINE_EMBEDDING_MODEL,
  semanticSearchInputSchema,
  stockUpdateInputSchema,
} from "../src/catalog-contracts.js";
import { embeddingVectorSchema } from "../src/catalog-embeddings.js";
import { DeterministicEmbeddingProvider } from "../src/testing/deterministic-embeddings.js";

describe("Lesson 13 OpenRouter contracts", () => {
  it("фіксує OpenRouter embeddings model і розмірність", () => {
    expect(LESSON13_EMBEDDING_MODEL).toBe("openai/text-embedding-3-small");
    expect(LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS).toBe(1536);
  });

  it("обмежує кількість результатів і відхиляє зайві поля", () => {
    expect(() =>
      semanticSearchInputSchema.parse({
        query: "зимовий одяг",
        limit: 21,
        sql: "DROP TABLE products",
      }),
    ).toThrow();
  });

  it("приймає лише embedding потрібної розмірності", () => {
    expect(
      embeddingVectorSchema.parse(Array(LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS).fill(0)),
    ).toHaveLength(LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS);
    expect(() => embeddingVectorSchema.parse([0, 1])).toThrow();
  });

  it("валідує контрольований write-контракт", () => {
    expect(
      stockUpdateInputSchema.parse({
        productId: "product-alpha-jacket",
        stock: 12,
        reason: "Планова інвентаризація",
      }),
    ).toEqual({
      productId: "product-alpha-jacket",
      stock: 12,
      reason: "Планова інвентаризація",
    });
    expect(() =>
      stockUpdateInputSchema.parse({
        productId: "product-alpha-jacket'; DROP TABLE products; --",
        stock: -1,
        reason: "ні",
      }),
    ).toThrow();
  });
});

describe("DeterministicEmbeddingProvider", () => {
  it("повертає 1536-вимірний вектор без мережі", async () => {
    const provider = new DeterministicEmbeddingProvider();
    const embedding = await provider.embed("теплий зимовий одяг");

    expect(provider.model).toBe(LESSON13_OFFLINE_EMBEDDING_MODEL);
    expect(embedding).toHaveLength(LESSON13_OPENROUTER_EMBEDDING_DIMENSIONS);
    expect(embedding.filter((value) => value !== 0)).toHaveLength(1);
  });

  it("розрізняє теми та відхиляє порожній вхід", async () => {
    const provider = new DeterministicEmbeddingProvider();
    const winter = await provider.embed("зимова куртка");
    const code = await provider.embed("книга про код");

    expect(winter).not.toEqual(code);
    await expect(provider.embed("   ")).rejects.toThrow(RangeError);
  });

  it("є детермінованим для однакового входу", async () => {
    const provider = new DeterministicEmbeddingProvider();

    expect(await provider.embed("водостійкий дощовик")).toEqual(
      await provider.embed("водостійкий дощовик"),
    );
  });
});
