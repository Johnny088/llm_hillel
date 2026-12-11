// import express, { type Express, type NextFunction, type Request, type Response } from "express";
// import { z } from "zod";
// import { calculateCost, MODEL_PRICES, type ModelPricing } from "./config/pricing.js";
// import { createApiError, DocumentAiError, type ApiErrorResponse } from "./lib/errors.js";
// import { calculateCacheHitRate, extractUsageMetrics } from "./lib/metrics.js";
// import { sendSseHeaders, writeSseEvent } from "./lib/sse.js";
// import { AgentRequestSchema } from "./schemas/agent-request.js";
// import { DocumentRequestSchema } from "./schemas/document-request.js";
// import type { Extraction } from "./schemas/extraction.js";
// import type { DocumentAi } from "./services/document-ai.js";
// import type { AgentRunResult, ToolCallingAgent } from "./services/tool-calling-agent.js";

// import {
//   ConversationMessageRequestSchema,
//   ConversationResetRequestSchema,
// } from "./schemas/conversation-request.js";
// import type {
//   ConversationRunResult,
//   ConversationService,
// } from "./services/conversation-manager.js";
// import { RagRequestSchema } from "./schemas/rag-request.js";
// import type { RagRunResult, RagService } from "./services/rag-assistant.js";
// import type { AgentLoopResult, AgentLoopService } from "./services/agent-loop.js";
// import type { ReportWorkflowResult, ReportWorkflowService } from "./services/report-workflow.js";

// export interface AppDependencies {
//   ai: DocumentAi;
//   toolAgent?: ToolCallingAgent;
//   now?: () => number;
//   prices?: Readonly<Record<string, ModelPricing>>;
// }

// export interface Lesson04AppDependencies extends AppDependencies {
//   mcpAgent?: ToolCallingAgent;
// }

// export interface Lesson05OpenRouterAppDependencies extends Lesson04AppDependencies {
//   conversationManager?: ConversationService;
// }

// export interface Lesson06OpenRouterAppDependencies extends Lesson05OpenRouterAppDependencies {
//   ragAssistant?: RagService;
// }

// export interface Lesson07OpenRouterAppDependencies extends Lesson06OpenRouterAppDependencies {
//   agentLoop?: AgentLoopService;
//   reportWorkflow?: ReportWorkflowService;
// }

// export interface ExtractionApiResponse {
//   data: Extraction;
//   usage: ReturnType<typeof extractUsageMetrics>;
//   metrics: {
//     model: string;
//     totalLatencyMs: number;
//     cacheHitRate: number;
//   } & ReturnType<typeof calculateCost>;
// }

// type StreamTerminalState = "pending" | "completed" | "incomplete" | "failed" | "refused";

// type HttpErrorLike = {
//   status?: number;
//   type?: string;
// };

// function isHttpErrorLike(error: unknown): error is HttpErrorLike {
//   return typeof error === "object" && error !== null;
// }

// function describeStreamFailure(reason: string): { code: string; message: string } {
//   if (reason === "rate_limit_exceeded" || reason === "429") {
//     return {
//       code: "UPSTREAM_RATE_LIMITED",
//       message: "OpenRouter тимчасово обмежив частоту запитів.",
//     };
//   }

//   if (reason === "timeout") {
//     return {
//       code: "GATEWAY_TIMEOUT",
//       message: "Перевищено час очікування відповіді OpenRouter API.",
//     };
//   }

//   if (reason === "provider_overloaded") {
//     return {
//       code: "UPSTREAM_UNAVAILABLE",
//       message: "OpenRouter або провайдер моделі тимчасово недоступний.",
//     };
//   }

//   if (reason === "refusal" || reason === "content_policy_violation") {
//     return { code: "REQUEST_REFUSED", message: "Модель відхилила запит." };
//   }

//   return { code: "RESPONSE_FAILED", message: "Не вдалося виконати генерацію." };
// }

// export function createApp(dependencies: Lesson07OpenRouterAppDependencies): Express {
//   const app = express();
//   const now = dependencies.now ?? (() => performance.now());
//   const prices = dependencies.prices ?? MODEL_PRICES;

//   app.disable("x-powered-by");
//   app.use(express.json({ limit: "32kb" }));

//   app.get("/health", (_request, response) => {
//     response.json({ status: "ok" });
//   });

//   app.post(
//     "/api/agent",
//     async (
//       request: Request,
//       response: Response<AgentRunResult | ApiErrorResponse>,
//       next: NextFunction,
//     ): Promise<void> => {
//       const parsedRequest = AgentRequestSchema.safeParse(request.body);

//       if (!parsedRequest.success) {
//         response
//           .status(400)
//           .json(
//             createApiError(
//               "INVALID_INPUT",
//               "Невалідний запит.",
//               z.flattenError(parsedRequest.error),
//             ),
//           );
//         return;
//       }

//       if (!dependencies.toolAgent) {
//         response
//           .status(503)
//           .json(createApiError("SERVICE_UNAVAILABLE", "Tool-calling runtime не налаштовано."));
//         return;
//       }

//       try {
//         response.json(await dependencies.toolAgent.run(parsedRequest.data.message));
//       } catch (error) {
//         next(error);
//       }
//     },
//   );

//   app.post(
//     "/api/agent/research",
//     async (
//       request: Request,
//       response: Response<AgentRunResult | ApiErrorResponse>,
//     ): Promise<void> => {
//       const parsedRequest = AgentRequestSchema.safeParse(request.body);

//       if (!parsedRequest.success) {
//         response
//           .status(400)
//           .json(
//             createApiError(
//               "INVALID_INPUT",
//               "Невалідний запит.",
//               z.flattenError(parsedRequest.error),
//             ),
//           );
//         return;
//       }

//       if (!dependencies.mcpAgent) {
//         response
//           .status(503)
//           .json(createApiError("SERVICE_UNAVAILABLE", "MCP runtime не налаштовано."));
//         return;
//       }

//       try {
//         response.json(await dependencies.mcpAgent.run(parsedRequest.data.message));
//       } catch (error: unknown) {
//         console.error("[MCP Agent Error]", {
//           errorName: error instanceof Error ? error.name : "UnknownError",
//         });
//         response
//           .status(502)
//           .json(createApiError("MCP_AGENT_ERROR", "Не вдалося виконати MCP-запит."));
//       }
//     },
//   );

//   app.post(
//     "/api/documents/extract",
//     async (
//       request: Request,
//       response: Response<ExtractionApiResponse | ApiErrorResponse>,
//       next: NextFunction,
//     ): Promise<void> => {
//       const parsedRequest = DocumentRequestSchema.safeParse(request.body);

//       if (!parsedRequest.success) {
//         response
//           .status(400)
//           .json(
//             createApiError(
//               "INVALID_INPUT",
//               "Невалідний запит.",
//               z.flattenError(parsedRequest.error),
//             ),
//           );
//         return;
//       }

//       const startedAt = now();

//       try {
//         const result = await dependencies.ai.extract(parsedRequest.data.content);
//         const usage = extractUsageMetrics(result.usage);
//         const cacheHitRate = calculateCacheHitRate(usage.inputTokens, usage.cachedTokens);

//         response.json({
//           data: result.data,
//           usage,
//           metrics: {
//             model: result.model,
//             totalLatencyMs: Math.max(0, Math.round(now() - startedAt)),
//             cacheHitRate,
//             ...calculateCost(result.model, usage, prices, result.usage?.provider_cost_usd),
//           },
//         });
//       } catch (error) {
//         next(error);
//       }
//     },
//   );

//   app.post(
//     "/api/documents/summary/stream",
//     async (request: Request, response: Response<ApiErrorResponse | void>): Promise<void> => {
//       const parsedRequest = DocumentRequestSchema.safeParse(request.body);

//       if (!parsedRequest.success) {
//         response
//           .status(400)
//           .json(
//             createApiError(
//               "INVALID_INPUT",
//               "Невалідний запит.",
//               z.flattenError(parsedRequest.error),
//             ),
//           );
//         return;
//       }

//       const controller = new AbortController();
//       const abortIfOpen = (): void => {
//         if (!response.writableEnded) {
//           controller.abort();
//         }
//       };

//       request.once("aborted", abortIfOpen);
//       response.once("close", abortIfOpen);

//       const startedAt = now();
//       let firstDeltaAt: number | null = null;
//       let terminalState: StreamTerminalState = "pending";

//       sendSseHeaders(response);

//       try {
//         for await (const event of dependencies.ai.streamSummary(
//           parsedRequest.data.content,
//           controller.signal,
//         )) {
//           if (controller.signal.aborted || response.writableEnded) {
//             return;
//           }

//           switch (event.type) {
//             case "delta":
//               firstDeltaAt ??= now();
//               writeSseEvent(response, "delta", { delta: event.delta });
//               break;

//             case "refused":
//               terminalState = "refused";
//               break;

//             case "incomplete":
//               terminalState = "incomplete";
//               writeSseEvent(response, "error", {
//                 code: "INCOMPLETE_RESPONSE",
//                 message: "Генерацію не було завершено.",
//                 reason: event.reason,
//               });
//               break;

//             case "failed": {
//               terminalState = "failed";
//               const failure = describeStreamFailure(event.reason);
//               writeSseEvent(response, "error", {
//                 ...failure,
//                 reason: event.reason,
//               });
//               break;
//             }

//             case "completed": {
//               terminalState = terminalState === "refused" ? "refused" : "completed";
//               const usage = extractUsageMetrics(event.usage);
//               const totalLatencyMs = Math.max(0, Math.round(now() - startedAt));
//               const ttftMs =
//                 firstDeltaAt === null ? null : Math.max(0, Math.round(firstDeltaAt - startedAt));

//               writeSseEvent(response, "usage", {
//                 usage,
//                 metrics: {
//                   model: event.model,
//                   ttftMs,
//                   totalLatencyMs,
//                   cacheHitRate: calculateCacheHitRate(usage.inputTokens, usage.cachedTokens),
//                   ...calculateCost(event.model, usage, prices, event.usage?.provider_cost_usd),
//                 },
//               });
//               break;
//             }
//           }

//           if (terminalState === "incomplete" || terminalState === "failed") {
//             break;
//           }
//         }

//         if (controller.signal.aborted || response.writableEnded) {
//           return;
//         }

//         if (terminalState === "completed") {
//           writeSseEvent(response, "done", { status: "completed" });
//         } else if (terminalState === "refused") {
//           writeSseEvent(response, "error", {
//             code: "REQUEST_REFUSED",
//             message: "Модель відхилила запит.",
//           });
//         } else if (terminalState === "pending") {
//           writeSseEvent(response, "error", {
//             code: "STREAM_ENDED_UNEXPECTEDLY",
//             message: "Потік завершився без термінальної події.",
//           });
//         }

//         response.end();
//       } catch (error) {
//         if (controller.signal.aborted || response.writableEnded) {
//           return;
//         }

//         const mapped =
//           error instanceof DocumentAiError
//             ? error
//             : new DocumentAiError("STREAM_ERROR", "Помилка потокової передачі.", 502);

//         writeSseEvent(response, "error", {
//           code: mapped.code,
//           message: mapped.message,
//         });
//         response.end();
//       } finally {
//         request.off("aborted", abortIfOpen);
//         response.off("close", abortIfOpen);
//       }
//     },
//   );

//   app.post(
//     "/api/agent/conversation",
//     async (
//       request: Request,
//       response: Response<ConversationRunResult | ApiErrorResponse>,
//     ): Promise<void> => {
//       const parsedRequest = ConversationMessageRequestSchema.safeParse(request.body);

//       if (!parsedRequest.success) {
//         response
//           .status(400)
//           .json(
//             createApiError(
//               "INVALID_INPUT",
//               "Невалідний запит.",
//               z.flattenError(parsedRequest.error),
//             ),
//           );
//         return;
//       }

//       if (!dependencies.conversationManager) {
//         response
//           .status(503)
//           .json(createApiError("SERVICE_UNAVAILABLE", "Conversation runtime не налаштовано."));
//         return;
//       }

//       try {
//         response.json(await dependencies.conversationManager.send(parsedRequest.data));
//       } catch (error: unknown) {
//         console.error("[OpenRouter Conversation Error]", {
//           errorName: error instanceof Error ? error.name : "UnknownError",
//         });
//         response
//           .status(502)
//           .json(createApiError("CONVERSATION_ERROR", "Не вдалося продовжити розмову."));
//       }
//     },
//   );

//   app.post(
//     "/api/agent/conversation/reset",
//     (
//       request: Request,
//       response: Response<{ status: "success"; reset: boolean } | ApiErrorResponse>,
//     ): void => {
//       const parsedRequest = ConversationResetRequestSchema.safeParse(request.body);

//       if (!parsedRequest.success) {
//         response
//           .status(400)
//           .json(
//             createApiError(
//               "INVALID_INPUT",
//               "Невалідний запит.",
//               z.flattenError(parsedRequest.error),
//             ),
//           );
//         return;
//       }

//       if (!dependencies.conversationManager) {
//         response
//           .status(503)
//           .json(createApiError("SERVICE_UNAVAILABLE", "Conversation runtime не налаштовано."));
//         return;
//       }

//       response.json({
//         status: "success",
//         reset: dependencies.conversationManager.resetSession(parsedRequest.data.sessionId),
//       });
//     },
//   );

//   app.post(
//     "/api/agent/rag",
//     async (
//       request: Request,
//       response: Response<RagRunResult | ApiErrorResponse>,
//     ): Promise<void> => {
//       const parsedRequest = RagRequestSchema.safeParse(request.body);

//       if (!parsedRequest.success) {
//         response
//           .status(400)
//           .json(
//             createApiError("INVALID_INPUT", "Невалідний RAG-запит.", parsedRequest.error.flatten()),
//           );
//         return;
//       }

//       if (!dependencies.ragAssistant) {
//         response
//           .status(503)
//           .json(createApiError("SERVICE_UNAVAILABLE", "RAG runtime не налаштовано."));
//         return;
//       }

//       try {
//         response.json(await dependencies.ragAssistant.answer(parsedRequest.data));
//       } catch (error: unknown) {
//         console.error("[RAG Error]", {
//           errorName: error instanceof Error ? error.name : "UnknownError",
//         });
//         response
//           .status(502)
//           .json(createApiError("RAG_ERROR", "Не вдалося виконати grounded RAG-запит."));
//       }
//     },
//   );

//   app.post(
//     "/api/agent/loop",
//     async (
//       request: Request,
//       response: Response<AgentLoopResult | ApiErrorResponse>,
//     ): Promise<void> => {
//       const parsedRequest = AgentRequestSchema.safeParse(request.body);

//       if (!parsedRequest.success) {
//         response
//           .status(400)
//           .json(
//             createApiError(
//               "INVALID_INPUT",
//               "Невалідний запит Agent Loop.",
//               z.flattenError(parsedRequest.error),
//             ),
//           );
//         return;
//       }

//       if (!dependencies.agentLoop) {
//         response
//           .status(503)
//           .json(createApiError("SERVICE_UNAVAILABLE", "Agent Loop runtime не налаштовано."));
//         return;
//       }

//       const controller = new AbortController();
//       const abortRequest = (): void => controller.abort();
//       const abortDisconnectedResponse = (): void => {
//         if (!response.writableEnded) {
//           controller.abort();
//         }
//       };

//       request.once("aborted", abortRequest);
//       response.once("close", abortDisconnectedResponse);

//       try {
//         const result = await dependencies.agentLoop.run(
//           parsedRequest.data.message,
//           controller.signal,
//         );

//         if (!response.destroyed) {
//           response.json(result);
//         }
//       } catch (error: unknown) {
//         console.error("[Agent Loop Error]", {
//           errorName: error instanceof Error ? error.name : "UnknownError",
//         });

//         if (!response.destroyed) {
//           response
//             .status(502)
//             .json(createApiError("AGENT_LOOP_ERROR", "Не вдалося виконати Agent Loop."));
//         }
//       } finally {
//         request.off("aborted", abortRequest);
//         response.off("close", abortDisconnectedResponse);
//       }
//     },
//   );

//   app.post(
//     "/api/workflow/report",
//     async (
//       request: Request,
//       response: Response<ReportWorkflowResult | ApiErrorResponse>,
//     ): Promise<void> => {
//       const parsedRequest = AgentRequestSchema.safeParse(request.body);

//       if (!parsedRequest.success) {
//         response
//           .status(400)
//           .json(
//             createApiError(
//               "INVALID_INPUT",
//               "Невалідний запит Report Workflow.",
//               z.flattenError(parsedRequest.error),
//             ),
//           );
//         return;
//       }

//       if (!dependencies.reportWorkflow) {
//         response
//           .status(503)
//           .json(createApiError("SERVICE_UNAVAILABLE", "Report Workflow runtime не налаштовано."));
//         return;
//       }

//       const controller = new AbortController();
//       const abortRequest = (): void => controller.abort();
//       const abortDisconnectedResponse = (): void => {
//         if (!response.writableEnded) controller.abort();
//       };
//       request.once("aborted", abortRequest);
//       response.once("close", abortDisconnectedResponse);

//       try {
//         const result = await dependencies.reportWorkflow.run(
//           parsedRequest.data.message,
//           controller.signal,
//         );
//         if (!response.destroyed) response.json(result);
//       } catch (error: unknown) {
//         console.error("[Report Workflow Error]", {
//           errorName: error instanceof Error ? error.name : "UnknownError",
//         });
//         if (!response.destroyed) {
//           response
//             .status(502)
//             .json(createApiError("REPORT_WORKFLOW_ERROR", "Не вдалося створити звіт."));
//         }
//       } finally {
//         request.off("aborted", abortRequest);
//         response.off("close", abortDisconnectedResponse);
//       }
//     },
//   );

//   app.use(
//     (
//       error: unknown,
//       _request: Request,
//       response: Response<ApiErrorResponse>,
//       next: NextFunction,
//     ): void => {
//       if (response.headersSent) {
//         next(error);
//         return;
//       }

//       if (error instanceof DocumentAiError) {
//         response.status(error.statusCode).json(createApiError(error.code, error.message));
//         return;
//       }

//       if (isHttpErrorLike(error) && error.status === 413) {
//         response
//           .status(413)
//           .json(createApiError("PAYLOAD_TOO_LARGE", "Тіло запиту перевищує дозволений розмір."));
//         return;
//       }

//       if (
//         error instanceof SyntaxError &&
//         isHttpErrorLike(error) &&
//         error.status === 400 &&
//         error.type === "entity.parse.failed"
//       ) {
//         response
//           .status(400)
//           .json(createApiError("MALFORMED_JSON", "Тіло запиту містить невалідний JSON."));
//         return;
//       }

//       response
//         .status(500)
//         .json(createApiError("INTERNAL_SERVER_ERROR", "Внутрішня помилка сервера."));
//     },
//   );

//   return app;
// }

import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { InputGuardrailTripwireTriggered } from "@openai/agents";
import { z } from "zod";
import { calculateCost, MODEL_PRICES, type ModelPricing } from "./config/pricing.js";
import { createApiError, DocumentAiError, type ApiErrorResponse } from "./lib/errors.js";
import { calculateCacheHitRate, extractUsageMetrics } from "./lib/metrics.js";
import { sendSseHeaders, writeSseEvent } from "./lib/sse.js";
import { AgentRequestSchema } from "./schemas/agent-request.js";
import { DocumentRequestSchema } from "./schemas/document-request.js";
import type { Extraction } from "./schemas/extraction.js";
import type { DocumentAi } from "./services/document-ai.js";
import type { AgentRunResult, ToolCallingAgent } from "./services/tool-calling-agent.js";
import {
  ConversationMessageRequestSchema,
  ConversationResetRequestSchema,
} from "./schemas/conversation-request.js";
import type {
  ConversationRunResult,
  ConversationService,
} from "./services/conversation-manager.js";
import { RagRequestSchema } from "./schemas/rag-request.js";
import type { RagRunResult, RagService } from "./services/rag-assistant.js";
import type { AgentLoopResult, AgentLoopService } from "./services/agent-loop.js";
import type { ReportWorkflowResult, ReportWorkflowService } from "./services/report-workflow.js";
import {
  PendingApprovalConflictError,
  PendingApprovalIndeterminateError,
  PendingApprovalNotFoundError,
  ReportReviewLimitReachedError,
  type ReportAgentService,
  type ReportAgentTurn,
} from "./services/agents-sdk-report.js";

const reportAgentRequestSchema = z.object({
  message: z.string().trim().min(1).max(2_000),
  sessionId: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[A-Za-z0-9_-]+$/),
});

const approvalDecisionSchema = z.object({
  approved: z.boolean(),
});

export interface AppDependencies {
  ai: DocumentAi;
  toolAgent?: ToolCallingAgent;
  now?: () => number;
  prices?: Readonly<Record<string, ModelPricing>>;
}

export interface Lesson04AppDependencies extends AppDependencies {
  mcpAgent?: ToolCallingAgent;
}

export interface Lesson05OpenRouterAppDependencies extends Lesson04AppDependencies {
  conversationManager?: ConversationService;
}

export interface Lesson06OpenRouterAppDependencies extends Lesson05OpenRouterAppDependencies {
  ragAssistant?: RagService;
}

export interface Lesson07OpenRouterAppDependencies extends Lesson06OpenRouterAppDependencies {
  agentLoop?: AgentLoopService;
  reportWorkflow?: ReportWorkflowService;
}

export interface Lesson09OpenRouterAppDependencies extends Lesson07OpenRouterAppDependencies {
  reportAgent?: ReportAgentService;
}

export interface ExtractionApiResponse {
  data: Extraction;
  usage: ReturnType<typeof extractUsageMetrics>;
  metrics: {
    model: string;
    totalLatencyMs: number;
    cacheHitRate: number;
  } & ReturnType<typeof calculateCost>;
}

type StreamTerminalState = "pending" | "completed" | "incomplete" | "failed" | "refused";

type HttpErrorLike = {
  status?: number;
  type?: string;
};

function isHttpErrorLike(error: unknown): error is HttpErrorLike {
  return typeof error === "object" && error !== null;
}

function describeStreamFailure(reason: string): { code: string; message: string } {
  if (reason === "rate_limit_exceeded" || reason === "429") {
    return {
      code: "UPSTREAM_RATE_LIMITED",
      message: "OpenRouter тимчасово обмежив частоту запитів.",
    };
  }

  if (reason === "timeout") {
    return {
      code: "GATEWAY_TIMEOUT",
      message: "Перевищено час очікування відповіді OpenRouter API.",
    };
  }

  if (reason === "provider_overloaded") {
    return {
      code: "UPSTREAM_UNAVAILABLE",
      message: "OpenRouter або провайдер моделі тимчасово недоступний.",
    };
  }

  if (reason === "refusal" || reason === "content_policy_violation") {
    return { code: "REQUEST_REFUSED", message: "Модель відхилила запит." };
  }

  return { code: "RESPONSE_FAILED", message: "Не вдалося виконати генерацію." };
}

export function createApp(dependencies: Lesson09OpenRouterAppDependencies): Express {
  const app = express();
  const now = dependencies.now ?? (() => performance.now());
  const prices = dependencies.prices ?? MODEL_PRICES;

  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));

  app.get("/health", (_request, response) => {
    response.json({ status: "ok" });
  });

  app.post(
    "/api/agent",
    async (
      request: Request,
      response: Response<AgentRunResult | ApiErrorResponse>,
      next: NextFunction,
    ): Promise<void> => {
      const parsedRequest = AgentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.toolAgent) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Tool-calling runtime не налаштовано."));
        return;
      }

      try {
        response.json(await dependencies.toolAgent.run(parsedRequest.data.message));
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/api/agent/research",
    async (
      request: Request,
      response: Response<AgentRunResult | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = AgentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.mcpAgent) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "MCP runtime не налаштовано."));
        return;
      }

      try {
        response.json(await dependencies.mcpAgent.run(parsedRequest.data.message));
      } catch (error: unknown) {
        console.error("[MCP Agent Error]", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        response
          .status(502)
          .json(createApiError("MCP_AGENT_ERROR", "Не вдалося виконати MCP-запит."));
      }
    },
  );

  app.post(
    "/api/documents/extract",
    async (
      request: Request,
      response: Response<ExtractionApiResponse | ApiErrorResponse>,
      next: NextFunction,
    ): Promise<void> => {
      const parsedRequest = DocumentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      const startedAt = now();

      try {
        const result = await dependencies.ai.extract(parsedRequest.data.content);
        const usage = extractUsageMetrics(result.usage);
        const cacheHitRate = calculateCacheHitRate(usage.inputTokens, usage.cachedTokens);

        response.json({
          data: result.data,
          usage,
          metrics: {
            model: result.model,
            totalLatencyMs: Math.max(0, Math.round(now() - startedAt)),
            cacheHitRate,
            ...calculateCost(result.model, usage, prices, result.usage?.provider_cost_usd),
          },
        });
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/api/documents/summary/stream",
    async (request: Request, response: Response<ApiErrorResponse | void>): Promise<void> => {
      const parsedRequest = DocumentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      const controller = new AbortController();
      const abortIfOpen = (): void => {
        if (!response.writableEnded) {
          controller.abort();
        }
      };

      request.once("aborted", abortIfOpen);
      response.once("close", abortIfOpen);

      const startedAt = now();
      let firstDeltaAt: number | null = null;
      let terminalState: StreamTerminalState = "pending";

      sendSseHeaders(response);

      try {
        for await (const event of dependencies.ai.streamSummary(
          parsedRequest.data.content,
          controller.signal,
        )) {
          if (controller.signal.aborted || response.writableEnded) {
            return;
          }

          switch (event.type) {
            case "delta":
              firstDeltaAt ??= now();
              writeSseEvent(response, "delta", { delta: event.delta });
              break;

            case "refused":
              terminalState = "refused";
              break;

            case "incomplete":
              terminalState = "incomplete";
              writeSseEvent(response, "error", {
                code: "INCOMPLETE_RESPONSE",
                message: "Генерацію не було завершено.",
                reason: event.reason,
              });
              break;

            case "failed": {
              terminalState = "failed";
              const failure = describeStreamFailure(event.reason);
              writeSseEvent(response, "error", {
                ...failure,
                reason: event.reason,
              });
              break;
            }

            case "completed": {
              terminalState = terminalState === "refused" ? "refused" : "completed";
              const usage = extractUsageMetrics(event.usage);
              const totalLatencyMs = Math.max(0, Math.round(now() - startedAt));
              const ttftMs =
                firstDeltaAt === null ? null : Math.max(0, Math.round(firstDeltaAt - startedAt));

              writeSseEvent(response, "usage", {
                usage,
                metrics: {
                  model: event.model,
                  ttftMs,
                  totalLatencyMs,
                  cacheHitRate: calculateCacheHitRate(usage.inputTokens, usage.cachedTokens),
                  ...calculateCost(event.model, usage, prices, event.usage?.provider_cost_usd),
                },
              });
              break;
            }
          }

          if (terminalState === "incomplete" || terminalState === "failed") {
            break;
          }
        }

        if (controller.signal.aborted || response.writableEnded) {
          return;
        }

        if (terminalState === "completed") {
          writeSseEvent(response, "done", { status: "completed" });
        } else if (terminalState === "refused") {
          writeSseEvent(response, "error", {
            code: "REQUEST_REFUSED",
            message: "Модель відхилила запит.",
          });
        } else if (terminalState === "pending") {
          writeSseEvent(response, "error", {
            code: "STREAM_ENDED_UNEXPECTEDLY",
            message: "Потік завершився без термінальної події.",
          });
        }

        response.end();
      } catch (error) {
        if (controller.signal.aborted || response.writableEnded) {
          return;
        }

        const mapped =
          error instanceof DocumentAiError
            ? error
            : new DocumentAiError("STREAM_ERROR", "Помилка потокової передачі.", 502);

        writeSseEvent(response, "error", {
          code: mapped.code,
          message: mapped.message,
        });
        response.end();
      } finally {
        request.off("aborted", abortIfOpen);
        response.off("close", abortIfOpen);
      }
    },
  );

  app.post(
    "/api/agent/conversation",
    async (
      request: Request,
      response: Response<ConversationRunResult | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = ConversationMessageRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.conversationManager) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Conversation runtime не налаштовано."));
        return;
      }

      try {
        response.json(await dependencies.conversationManager.send(parsedRequest.data));
      } catch (error: unknown) {
        console.error("[OpenRouter Conversation Error]", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        response
          .status(502)
          .json(createApiError("CONVERSATION_ERROR", "Не вдалося продовжити розмову."));
      }
    },
  );

  app.post(
    "/api/agent/conversation/reset",
    (
      request: Request,
      response: Response<{ status: "success"; reset: boolean } | ApiErrorResponse>,
    ): void => {
      const parsedRequest = ConversationResetRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.conversationManager) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Conversation runtime не налаштовано."));
        return;
      }

      response.json({
        status: "success",
        reset: dependencies.conversationManager.resetSession(parsedRequest.data.sessionId),
      });
    },
  );

  app.post(
    "/api/agent/rag",
    async (
      request: Request,
      response: Response<RagRunResult | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = RagRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError("INVALID_INPUT", "Невалідний RAG-запит.", parsedRequest.error.flatten()),
          );
        return;
      }

      if (!dependencies.ragAssistant) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "RAG runtime не налаштовано."));
        return;
      }

      try {
        response.json(await dependencies.ragAssistant.answer(parsedRequest.data));
      } catch (error: unknown) {
        console.error("[RAG Error]", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        response
          .status(502)
          .json(createApiError("RAG_ERROR", "Не вдалося виконати grounded RAG-запит."));
      }
    },
  );

  app.post(
    "/api/agent/loop",
    async (
      request: Request,
      response: Response<AgentLoopResult | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = AgentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит Agent Loop.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.agentLoop) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Agent Loop runtime не налаштовано."));
        return;
      }

      const controller = new AbortController();
      const abortRequest = (): void => controller.abort();
      const abortDisconnectedResponse = (): void => {
        if (!response.writableEnded) {
          controller.abort();
        }
      };

      request.once("aborted", abortRequest);
      response.once("close", abortDisconnectedResponse);

      try {
        const result = await dependencies.agentLoop.run(
          parsedRequest.data.message,
          controller.signal,
        );

        if (!response.destroyed) {
          response.json(result);
        }
      } catch (error: unknown) {
        console.error("[Agent Loop Error]", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });

        if (!response.destroyed) {
          response
            .status(502)
            .json(createApiError("AGENT_LOOP_ERROR", "Не вдалося виконати Agent Loop."));
        }
      } finally {
        request.off("aborted", abortRequest);
        response.off("close", abortDisconnectedResponse);
      }
    },
  );

  app.post(
    "/api/workflow/report",
    async (
      request: Request,
      response: Response<ReportWorkflowResult | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = AgentRequestSchema.safeParse(request.body);

      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит Report Workflow.",
              z.flattenError(parsedRequest.error),
            ),
          );
        return;
      }

      if (!dependencies.reportWorkflow) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Report Workflow runtime не налаштовано."));
        return;
      }

      const controller = new AbortController();
      const abortRequest = (): void => controller.abort();
      const abortDisconnectedResponse = (): void => {
        if (!response.writableEnded) controller.abort();
      };
      request.once("aborted", abortRequest);
      response.once("close", abortDisconnectedResponse);

      try {
        const result = await dependencies.reportWorkflow.run(
          parsedRequest.data.message,
          controller.signal,
        );
        if (!response.destroyed) response.json(result);
      } catch (error: unknown) {
        console.error("[Report Workflow Error]", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        if (!response.destroyed) {
          response
            .status(502)
            .json(createApiError("REPORT_WORKFLOW_ERROR", "Не вдалося створити звіт."));
        }
      } finally {
        request.off("aborted", abortRequest);
        response.off("close", abortDisconnectedResponse);
      }
    },
  );

  app.post(
    "/api/agents/report",
    async (
      request: Request,
      response: Response<ReportAgentTurn | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedRequest = reportAgentRequestSchema.safeParse(request.body);
      if (!parsedRequest.success) {
        response
          .status(400)
          .json(
            createApiError(
              "INVALID_INPUT",
              "Невалідний запит Agents SDK workflow.",
              parsedRequest.error.flatten(),
            ),
          );
        return;
      }

      if (dependencies.reportAgent === undefined) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Agents SDK runtime не налаштовано."));
        return;
      }

      const controller = new AbortController();
      const abortRequest = (): void => controller.abort();
      const abortDisconnectedResponse = (): void => {
        if (!response.writableEnded) controller.abort();
      };
      request.once("aborted", abortRequest);
      response.once("close", abortDisconnectedResponse);

      try {
        const result = await dependencies.reportAgent.start(
          parsedRequest.data.message,
          parsedRequest.data.sessionId,
          controller.signal,
        );
        if (!response.destroyed) {
          response.status(result.status === "approval_required" ? 202 : 200).json(result);
        }
      } catch (error: unknown) {
        sendAgentError(response, error);
      } finally {
        request.off("aborted", abortRequest);
        response.off("close", abortDisconnectedResponse);
      }
    },
  );

  app.post(
    "/api/agents/report/:runId/decision",
    async (
      request: Request,
      response: Response<ReportAgentTurn | ApiErrorResponse>,
    ): Promise<void> => {
      const parsedDecision = approvalDecisionSchema.safeParse(request.body);
      const runId = request.params.runId;
      if (!parsedDecision.success || typeof runId !== "string" || runId.trim() === "") {
        response
          .status(400)
          .json(createApiError("INVALID_INPUT", "Невалідне рішення Human Approval."));
        return;
      }

      if (dependencies.reportAgent === undefined) {
        response
          .status(503)
          .json(createApiError("SERVICE_UNAVAILABLE", "Agents SDK runtime не налаштовано."));
        return;
      }

      try {
        const result = await dependencies.reportAgent.decide(runId, parsedDecision.data.approved);
        response.status(result.status === "approval_required" ? 202 : 200).json(result);
      } catch (error: unknown) {
        sendAgentError(response, error);
      }
    },
  );

  app.use(
    (
      error: unknown,
      _request: Request,
      response: Response<ApiErrorResponse>,
      next: NextFunction,
    ): void => {
      if (response.headersSent) {
        next(error);
        return;
      }

      if (error instanceof DocumentAiError) {
        response.status(error.statusCode).json(createApiError(error.code, error.message));
        return;
      }

      if (isHttpErrorLike(error) && error.status === 413) {
        response
          .status(413)
          .json(createApiError("PAYLOAD_TOO_LARGE", "Тіло запиту перевищує дозволений розмір."));
        return;
      }

      if (
        error instanceof SyntaxError &&
        isHttpErrorLike(error) &&
        error.status === 400 &&
        error.type === "entity.parse.failed"
      ) {
        response
          .status(400)
          .json(createApiError("MALFORMED_JSON", "Тіло запиту містить невалідний JSON."));
        return;
      }

      response
        .status(500)
        .json(createApiError("INTERNAL_SERVER_ERROR", "Внутрішня помилка сервера."));
    },
  );

  return app;
}

function sendAgentError(
  response: Response<ReportAgentTurn | ApiErrorResponse>,
  error: unknown,
): void {
  console.error("[Agents SDK Workflow Error]", {
    errorName: error instanceof Error ? error.name : "UnknownError",
  });

  if (response.destroyed) return;
  if (error instanceof InputGuardrailTripwireTriggered) {
    response
      .status(400)
      .json(createApiError("GUARDRAIL_BLOCKED", "Input guardrail заблокував запит."));
  } else if (error instanceof PendingApprovalNotFoundError) {
    response.status(404).json(createApiError("APPROVAL_NOT_FOUND", error.message));
  } else if (error instanceof PendingApprovalConflictError) {
    response.status(409).json(createApiError("APPROVAL_CONFLICT", error.message));
  } else if (error instanceof PendingApprovalIndeterminateError) {
    response.status(409).json(createApiError("APPROVAL_INDETERMINATE", error.message));
  } else if (error instanceof ReportReviewLimitReachedError) {
    response
      .status(409)
      .json(
        createApiError(
          "REPORT_REVIEW_LIMIT_REACHED",
          "Reviewer не схвалив звіт у встановленій кількості спроб.",
        ),
      );
  } else {
    response
      .status(502)
      .json(createApiError("AGENTS_SDK_ERROR", "Не вдалося виконати Agents SDK workflow."));
  }
}
