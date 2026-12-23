import type { PostgresCatalogEmbeddingStore } from "./catalog-repository.js";
import type { EmbeddingProvider } from "./catalog-embeddings.js";

export async function seedCatalogEmbeddings(
  store: PostgresCatalogEmbeddingStore,
  embeddingProvider: EmbeddingProvider,
): Promise<number> {
  const products = await store.findProductsForEmbedding(embeddingProvider.model);

  for (const product of products) {
    const embedding = await embeddingProvider.embed(`${product.name}\n${product.description}`);
    await store.saveEmbedding(product.id, embedding, embeddingProvider.model);
  }

  return products.length;
}
