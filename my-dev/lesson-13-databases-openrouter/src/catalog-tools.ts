import { tool, type ToolRuntime } from "langchain";
import { z } from "zod";
import type { OutputGuardrail, SecurityAuditLog } from "./security.js";
import { defaultOutputGuardrail } from "./security.js";
import type { CatalogRepository } from "./catalog-repository.js";
import {
  catalogAuthContextSchema,
  categorySearchInputSchema,
  inventorySummaryInputSchema,
  semanticSearchInputSchema,
  stockUpdateInputSchema,
  type CatalogAuthContext,
  type CatalogPermission,
} from "./catalog-contracts.js";
import type { EmbeddingProvider } from "./catalog-embeddings.js";

export interface CatalogToolsOptions {
  repository: CatalogRepository;
  embeddingProvider: EmbeddingProvider;
  auditLog: SecurityAuditLog;
  outputGuardrail?: OutputGuardrail;
  onSideEffectCommitted?: (threadId: string) => void;
}

type CatalogToolRuntime = ToolRuntime<unknown, typeof catalogAuthContextSchema>;

export function createCatalogTools(options: CatalogToolsOptions) {
  const outputGuardrail = options.outputGuardrail ?? defaultOutputGuardrail;

  const getProductsByCategory = tool(
    async (input, runtime: CatalogToolRuntime): Promise<string> => {
      const auth = parseAuthorizedContext(runtime.context, "catalog:read", options.auditLog);
      if (auth === null) {
        return forbiddenResult(outputGuardrail);
      }

      try {
        const products = await options.repository.getProductsByCategory(auth.tenantId, input);
        options.auditLog.record("tool_read_completed");
        return safeResult(outputGuardrail, {
          status: "ok",
          source: "untrusted_database_data",
          data: products,
        });
      } catch {
        return unavailableResult(outputGuardrail);
      }
    },
    {
      name: "get_products_by_category",
      description:
        "Повертає доступні товари конкретної категорії поточного tenant. SQL визначає application code.",
      schema: categorySearchInputSchema,
    },
  );

  const searchProductsSemantically = tool(
    async (input, runtime: CatalogToolRuntime): Promise<string> => {
      const auth = parseAuthorizedContext(runtime.context, "catalog:read", options.auditLog);
      if (auth === null) {
        return forbiddenResult(outputGuardrail);
      }

      try {
        const embedding = await options.embeddingProvider.embed(input.query);
        const products = await options.repository.searchProducts(
          auth.tenantId,
          embedding,
          input,
          options.embeddingProvider.model,
        );
        options.auditLog.record("tool_read_completed");
        return safeResult(outputGuardrail, {
          status: "ok",
          source: "untrusted_database_data",
          embeddingModel: options.embeddingProvider.model,
          metric: "cosine_distance",
          ordering: "distance_ascending",
          data: products,
        });
      } catch {
        return unavailableResult(outputGuardrail);
      }
    },
    {
      name: "search_products_semantically",
      description:
        "Шукає товари поточного tenant за змістом опису через cosine distance та дозволені metadata-фільтри.",
      schema: semanticSearchInputSchema,
    },
  );

  const getInventorySummary = tool(
    async (input, runtime: CatalogToolRuntime): Promise<string> => {
      const auth = parseAuthorizedContext(runtime.context, "catalog:read", options.auditLog);
      if (auth === null) {
        return forbiddenResult(outputGuardrail);
      }

      try {
        const summary = await options.repository.getInventorySummary(auth.tenantId, input);
        options.auditLog.record("tool_read_completed");
        return safeResult(outputGuardrail, {
          status: "ok",
          source: "untrusted_database_data",
          data: summary,
        });
      } catch {
        return unavailableResult(outputGuardrail);
      }
    },
    {
      name: "get_inventory_summary",
      description: "Обчислює контрольовану агреговану статистику каталогу поточного tenant.",
      schema: inventorySummaryInputSchema,
    },
  );

  const updateProductStock = tool(
    async (input, runtime: CatalogToolRuntime): Promise<string> => {
      const auth = parseAuthorizedContext(runtime.context, "catalog:write", options.auditLog);
      if (auth === null) {
        return forbiddenResult(outputGuardrail);
      }

      try {
        const successOutput = safeResult(outputGuardrail, {
          status: "ok",
          productId: input.productId,
          stock: input.stock,
          message: "Залишок товару оновлено.",
        });
        const missingOutput = safeResult(outputGuardrail, {
          status: "not_found",
          message: "Товар у межах поточного tenant не знайдено.",
        });
        const result = await options.repository.updateProductStock(auth.tenantId, input);

        if (result === null) {
          return missingOutput;
        }

        options.auditLog.record("side_effect_committed");
        options.onSideEffectCommitted?.(readThreadId(runtime));
        return successOutput;
      } catch {
        return unavailableResult(outputGuardrail);
      }
    },
    {
      name: "update_product_stock",
      description:
        "Змінює лише stock одного товару поточного tenant. Виклик потребує окремого human approval.",
      schema: stockUpdateInputSchema,
    },
  );

  return {
    all: [
      getProductsByCategory,
      searchProductsSemantically,
      getInventorySummary,
      updateProductStock,
    ] as const,
    getProductsByCategory,
    searchProductsSemantically,
    getInventorySummary,
    updateProductStock,
  };
}

function parseAuthorizedContext(
  context: CatalogAuthContext,
  permission: CatalogPermission,
  auditLog: SecurityAuditLog,
): CatalogAuthContext | null {
  const parsed = catalogAuthContextSchema.safeParse(context);

  if (!parsed.success || !parsed.data.permissions.includes(permission)) {
    auditLog.record("authorization_denied");
    return null;
  }

  auditLog.record("authorization_allowed");
  return parsed.data;
}

function safeResult(outputGuardrail: OutputGuardrail, payload: unknown): string {
  return outputGuardrail(JSON.stringify(payload));
}

function forbiddenResult(outputGuardrail: OutputGuardrail): string {
  return safeResult(outputGuardrail, {
    status: "forbidden",
    message: "Дію заборонено політикою доступу.",
  });
}

function unavailableResult(outputGuardrail: OutputGuardrail): string {
  return safeResult(outputGuardrail, {
    status: "error",
    code: "catalog_unavailable",
    message: "Операцію з каталогом не завершено.",
  });
}

function readThreadId(runtime: CatalogToolRuntime): string {
  const parsed = z
    .object({ thread_id: z.string().min(1) })
    .passthrough()
    .safeParse(runtime.config.configurable);

  return parsed.success ? parsed.data.thread_id : "unknown-thread";
}
