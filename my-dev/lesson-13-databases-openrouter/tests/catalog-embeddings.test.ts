import { afterEach, describe, expect, it, vi } from "vitest";
import { embeddingVectorSchema, OpenRouterEmbeddingProvider } from "../src/catalog-embeddings.js";

const options = {
  apiKey: "synthetic-key",
  baseURL: "https://openrouter.example/api/v1",
  httpReferer: "https://course.example/lesson-13",
  appTitle: "Lesson 13 OpenRouter tests",
  timeoutMs: 12_000,
  maxRetries: 0,
} as const;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OpenRouterEmbeddingProvider", () => {
  it("sends the OpenRouter embeddings request contract", async () => {
    const requests: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const request: { input: RequestInfo | URL; init?: RequestInit } = { input };
      if (init !== undefined) request.init = init;
      requests.push(request);
      return embeddingResponse(Array(1536).fill(0.125));
    });

    const provider = new OpenRouterEmbeddingProvider(options);
    const vector = await provider.embed("  зимова куртка  ");
    const requestBody = JSON.parse(String(requests[0]?.init?.body)) as Record<string, unknown>;

    expect(String(requests[0]?.input)).toBe("https://openrouter.example/api/v1/embeddings");
    expect(requestBody).toEqual({
      model: "openai/text-embedding-3-small",
      input: "зимова куртка",
      dimensions: 1536,
      encoding_format: "float",
    });
    expect(vector).toHaveLength(1536);
  });

  it("does not call the network for blank input", async () => {
    const fetchMock = vi.fn(async () => embeddingResponse(Array(1536).fill(0)));
    vi.stubGlobal("fetch", fetchMock);

    await expect(new OpenRouterEmbeddingProvider(options).embed("   ")).rejects.toThrow(RangeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["missing data", { data: [] }],
    ["missing vector", { data: [{ embedding: undefined }] }],
    ["wrong length", { data: [{ embedding: [0, 1] }] }],
  ])("rejects %s response vectors", async (_label, body) => {
    vi.stubGlobal("fetch", async () => embeddingResponse(body));

    await expect(new OpenRouterEmbeddingProvider(options).embed("query")).rejects.toThrow();
  });

  it("rejects nonfinite vectors at the shared boundary", () => {
    expect(() => embeddingVectorSchema.parse([NaN, ...Array(1535).fill(0)])).toThrow();
  });
});

function embeddingResponse(embedding: unknown): Response {
  return new Response(
    JSON.stringify(Array.isArray(embedding) ? { data: [{ embedding }] } : embedding),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}
