// import OpenAI from "openai";
// import { dirname, resolve } from "node:path";
// import { fileURLToPath } from "node:url";
// import type { Environment } from "./config/env.js";
// import { resolveModel } from "./config/models.js";
// import { OpenRouterDocumentAi } from "./services/openrouter-document-ai.js";
// import {
//   ChatCompletionsToolCallingAgent,
//   OpenAIChatCompletionsClient,
// } from "./services/tool-calling-agent.js";
// import { EducationalRateProvider } from "./tools/currency.js";
// import type { Lesson04AppDependencies } from "./app.js";
// import { connectFilesystemMcp } from "./mcp/filesystem-client.js";
// import type { LocalMcpClient } from "./mcp/filesystem-client.js";
// import {
//   McpWebSearchAgent,
//   OpenAIMcpChatCompletionsClient,
// } from "./services/mcp-web-search-agent.js";
// import type { Lesson05OpenRouterAppDependencies } from "./app.js";
// import { JsonConversationHistoryStore } from "./memory/conversation-history.js";
// import { JsonUserFactStore } from "./memory/user-facts.js";
// import {
//   ConversationManager,
//   OpenRouterConversationChatClient,
// } from "./services/conversation-manager.js";
// import { loadAgentModelConfiguration, type AgentModelConfiguration } from "./config/agent-model.js";
// import type { Lesson07OpenRouterAppDependencies } from "./app.js";
// import {
//   AgentLoop,
//   type AgentTraceEvent,
//   type OpenRouterModelTurnMetadata,
//   OpenRouterResponsesAgentModel,
// } from "./services/agent-loop.js";
// import { CourseKnowledgeTool } from "./tools/course-knowledge.js";
// import { preparedIndex, PreparedIndexQueryEmbedder } from "../data/prepared-index.js";
// import { RagAssistant, Retriever } from "./services/rag-assistant.js";
// import type { OpenRouterReportModelCallMetadata } from "./services/openrouter-report-workers.js";
// import {
//   OpenRouterResearchWorker,
//   OpenRouterReviewerWorker,
//   OpenRouterWriterWorker,
// } from "./services/openrouter-report-workers.js";
// import { ReportWorkflow } from "./services/report-workflow.js";

// export interface Lesson04Runtime {
//   openai: OpenAI;
//   dependencies: Lesson04AppDependencies;
//   close(): Promise<void>;
// }

// export interface Lesson04RuntimeOptions {
//   allowedDirectory?: string;
//   createFilesystemMcpClient?: (sandboxPath: string) => Promise<LocalMcpClient>;
// }

// export interface Lesson05OpenRouterRuntime extends Lesson04Runtime {
//   dependencies: Lesson05OpenRouterAppDependencies;
//   conversationManager: ConversationManager;
// }

// export interface Lesson05OpenRouterRuntimeOptions extends Lesson04RuntimeOptions {
//   userFactsPath?: string;
//   conversationHistoryPath?: string;
//   maxHistoryTurns?: number;
// }

// export interface Lesson07OpenRouterRuntime extends Lesson04Runtime {
//   dependencies: Lesson07OpenRouterAppDependencies;
//   agentModelConfiguration: AgentModelConfiguration;
// }

// export interface Lesson07OpenRouterRuntimeOptions extends Lesson05OpenRouterRuntimeOptions {
//   trace?: (event: AgentTraceEvent) => void;
//   onModelTurn?: (metadata: OpenRouterModelTurnMetadata) => void;
//   agentModelConfiguration?: AgentModelConfiguration;
// }

// export interface Lesson08OpenRouterRuntime extends Omit<Lesson07OpenRouterRuntime, "dependencies"> {
//   dependencies: Lesson07OpenRouterAppDependencies;
// }

// export interface Lesson08OpenRouterRuntimeOptions extends Lesson07OpenRouterRuntimeOptions {
//   onReportModelCall?: (metadata: OpenRouterReportModelCallMetadata) => void;
// }

// export type Lesson07OpenRouterEnvironment = Environment;

// export async function createLesson04Runtime(
//   environment: Environment,
//   options: Lesson04RuntimeOptions = {},
// ): Promise<Lesson04Runtime> {
//   const openai = new OpenAI({
//     apiKey: environment.OPENROUTER_API_KEY,
//     baseURL: environment.OPENROUTER_BASE_URL,
//     timeout: environment.OPENROUTER_TIMEOUT_MS,
//     maxRetries: 0,
//     defaultHeaders: {
//       "HTTP-Referer": environment.OPENROUTER_HTTP_REFERER,
//       "X-Title": environment.OPENROUTER_APP_TITLE,
//     },
//   });
//   const mainModel = resolveModel("main", environment);
//   const ai = new OpenRouterDocumentAi(openai, {
//     fastModel: resolveModel("fast", environment),
//     mainModel,
//     maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
//     reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
//   });
//   const currencyChatClient = new OpenAIChatCompletionsClient(openai, {
//     modelName: mainModel,
//     maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
//     reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
//   });
//   const toolAgent = new ChatCompletionsToolCallingAgent(
//     currencyChatClient,
//     new EducationalRateProvider(),
//   );
//   const moduleDirectory = dirname(fileURLToPath(import.meta.url));
//   const allowedDirectory = resolve(moduleDirectory, options.allowedDirectory ?? "../sandbox");
//   const createMcpClient = options.createFilesystemMcpClient ?? connectFilesystemMcp;
//   const mcpClient = await createMcpClient(allowedDirectory);

//   try {
//     const mcpChatClient = new OpenAIMcpChatCompletionsClient(openai, {
//       modelName: mainModel,
//       maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
//       reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
//     });
//     const mcpAgent = new McpWebSearchAgent(mcpChatClient, mcpClient);
//     let closed = false;

//     return {
//       openai,
//       dependencies: {
//         ai,
//         toolAgent,
//         mcpAgent,
//       },
//       close: async () => {
//         if (closed) {
//           return;
//         }

//         closed = true;
//         await mcpClient.close();
//       },
//     };
//   } catch {
//     await mcpClient.close().catch(() => undefined);
//     throw new Error("Не вдалося налаштувати локальний MCP runtime.");
//   }
// }

// export async function createLesson05Runtime(
//   environment: Environment,
//   options: Lesson05OpenRouterRuntimeOptions = {},
// ): Promise<Lesson05OpenRouterRuntime> {
//   const lesson04Runtime = await createLesson04Runtime(environment, {
//     ...(options.allowedDirectory === undefined
//       ? {}
//       : { allowedDirectory: options.allowedDirectory }),
//     ...(options.createFilesystemMcpClient === undefined
//       ? {}
//       : { createFilesystemMcpClient: options.createFilesystemMcpClient }),
//   });

//   try {
//     const moduleDirectory = dirname(fileURLToPath(import.meta.url));
//     const userFactsPath =
//       options.userFactsPath ?? resolve(moduleDirectory, "../data", "user-memory.json");
//     const conversationHistoryPath =
//       options.conversationHistoryPath ??
//       resolve(moduleDirectory, "../data", "conversation-history.json");
//     const conversationClient = new OpenRouterConversationChatClient(
//       lesson04Runtime.openai,
//       {
//         modelName: resolveModel("main", environment),
//         maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
//         reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
//       },
//       new JsonUserFactStore(userFactsPath),
//     );
//     const conversationManager = new ConversationManager(
//       conversationClient,
//       new JsonConversationHistoryStore(conversationHistoryPath),
//       options.maxHistoryTurns === undefined ? {} : { maxHistoryTurns: options.maxHistoryTurns },
//     );

//     return {
//       openai: lesson04Runtime.openai,
//       dependencies: {
//         ...lesson04Runtime.dependencies,
//         conversationManager,
//       },
//       conversationManager,
//       close: lesson04Runtime.close,
//     };
//   } catch (error: unknown) {
//     await lesson04Runtime.close().catch(() => undefined);
//     throw error;
//   }
// }

// export async function createLesson07OpenRouterRuntime(
//   environment: Lesson07OpenRouterEnvironment,
//   options: Lesson07OpenRouterRuntimeOptions = {},
// ): Promise<Lesson07OpenRouterRuntime> {
//   const {
//     trace,
//     onModelTurn,
//     agentModelConfiguration = loadAgentModelConfiguration({
//       OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
//     }),
//     ...memoryOptions
//   } = options;
//   const lesson05Runtime = await createLesson05Runtime(environment, memoryOptions);

//   try {
//     const retriever = new Retriever(preparedIndex, new PreparedIndexQueryEmbedder());
//     const ragAssistant = new RagAssistant(retriever, lesson05Runtime.conversationManager);
//     const knowledgeTool = new CourseKnowledgeTool(retriever);
//     const modelClient = new OpenRouterResponsesAgentModel(
//       lesson05Runtime.openai,
//       {
//         modelName: agentModelConfiguration.model,
//         maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
//         reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
//         ...(onModelTurn === undefined ? {} : { onTurn: onModelTurn }),
//       },
//       [knowledgeTool.definition],
//     );
//     const agentLoop = new AgentLoop(
//       modelClient,
//       [knowledgeTool],
//       trace === undefined ? {} : { trace },
//     );

//     return {
//       openai: lesson05Runtime.openai,
//       dependencies: {
//         ...lesson05Runtime.dependencies,
//         ragAssistant,
//         agentLoop,
//       },
//       agentModelConfiguration,
//       close: lesson05Runtime.close,
//     };
//   } catch (error) {
//     await lesson05Runtime.close();
//     throw error;
//   }
// }

// export async function createLesson08OpenRouterRuntime(
//   environment: Lesson07OpenRouterEnvironment,
//   options: Lesson08OpenRouterRuntimeOptions = {},
// ): Promise<Lesson08OpenRouterRuntime> {
//   const { onReportModelCall, ...lesson07Options } = options;
//   const lesson07Runtime = await createLesson07OpenRouterRuntime(environment, lesson07Options);

//   try {
//     const workerOptions = {
//       modelName: lesson07Runtime.agentModelConfiguration.model,
//       maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
//       reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
//       ...(onReportModelCall === undefined ? {} : { onModelCall: onReportModelCall }),
//     };
//     const reportWorkflow = new ReportWorkflow(
//       new OpenRouterResearchWorker(lesson07Runtime.openai, workerOptions),
//       new OpenRouterWriterWorker(lesson07Runtime.openai, workerOptions),
//       new OpenRouterReviewerWorker(lesson07Runtime.openai, workerOptions),
//     );

//     return {
//       ...lesson07Runtime,
//       dependencies: {
//         ...lesson07Runtime.dependencies,
//         reportWorkflow,
//       },
//     };
//   } catch (error: unknown) {
//     await lesson07Runtime.close().catch(() => undefined);
//     throw error;
//   }
// }

import OpenAI from "openai";
import { OpenAIResponsesModel } from "@openai/agents";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Environment } from "./config/env.js";
import { resolveModel } from "./config/models.js";
import { OpenRouterDocumentAi } from "./services/openrouter-document-ai.js";
import {
  ChatCompletionsToolCallingAgent,
  OpenAIChatCompletionsClient,
} from "./services/tool-calling-agent.js";
import { EducationalRateProvider } from "./tools/currency.js";
import type { Lesson04AppDependencies } from "./app.js";
import { connectFilesystemMcp } from "./mcp/filesystem-client.js";
import type { LocalMcpClient } from "./mcp/filesystem-client.js";
import {
  McpWebSearchAgent,
  OpenAIMcpChatCompletionsClient,
} from "./services/mcp-web-search-agent.js";
import type { Lesson05OpenRouterAppDependencies } from "./app.js";
import { JsonConversationHistoryStore } from "./memory/conversation-history.js";
import { JsonUserFactStore } from "./memory/user-facts.js";
import {
  ConversationManager,
  OpenRouterConversationChatClient,
} from "./services/conversation-manager.js";
import { loadAgentModelConfiguration, type AgentModelConfiguration } from "./config/agent-model.js";
import type { Lesson07OpenRouterAppDependencies } from "./app.js";
import {
  AgentLoop,
  type AgentTraceEvent,
  type OpenRouterModelTurnMetadata,
  OpenRouterResponsesAgentModel,
} from "./services/agent-loop.js";
import { CourseKnowledgeTool } from "./tools/course-knowledge.js";
import { preparedIndex, PreparedIndexQueryEmbedder } from "../data/prepared-index.js";
import { RagAssistant, Retriever } from "./services/rag-assistant.js";
import type { OpenRouterReportModelCallMetadata } from "./services/openrouter-report-workers.js";
import {
  OpenRouterResearchWorker,
  OpenRouterReviewerWorker,
  OpenRouterWriterWorker,
} from "./services/openrouter-report-workers.js";
import { ReportWorkflow } from "./services/report-workflow.js";
import { AgentsSdkReportService, type ReportAgentService } from "./services/agents-sdk-report.js";

export const REPORT_MODEL_SOURCE = "INHERITED_FROM_PREVIOUS_OPENROUTER" as const;

export interface Lesson09OpenRouterRuntime extends Omit<Lesson08OpenRouterRuntime, "dependencies"> {
  dependencies: Lesson07OpenRouterAppDependencies & { reportAgent: ReportAgentService };
  agentsModelConfiguration: {
    source: typeof REPORT_MODEL_SOURCE;
    model: string;
    reasoningEffort: Environment["OPENROUTER_REASONING_EFFORT"];
  };
}

export interface Lesson04Runtime {
  openai: OpenAI;
  dependencies: Lesson04AppDependencies;
  close(): Promise<void>;
}

export interface Lesson04RuntimeOptions {
  allowedDirectory?: string;
  createFilesystemMcpClient?: (sandboxPath: string) => Promise<LocalMcpClient>;
}

export interface Lesson05OpenRouterRuntime extends Lesson04Runtime {
  dependencies: Lesson05OpenRouterAppDependencies;
  conversationManager: ConversationManager;
}

export interface Lesson05OpenRouterRuntimeOptions extends Lesson04RuntimeOptions {
  userFactsPath?: string;
  conversationHistoryPath?: string;
  maxHistoryTurns?: number;
}

export interface Lesson07OpenRouterRuntime extends Lesson04Runtime {
  dependencies: Lesson07OpenRouterAppDependencies;
  agentModelConfiguration: AgentModelConfiguration;
}

export interface Lesson07OpenRouterRuntimeOptions extends Lesson05OpenRouterRuntimeOptions {
  trace?: (event: AgentTraceEvent) => void;
  onModelTurn?: (metadata: OpenRouterModelTurnMetadata) => void;
  agentModelConfiguration?: AgentModelConfiguration;
}

export interface Lesson08OpenRouterRuntime extends Omit<Lesson07OpenRouterRuntime, "dependencies"> {
  dependencies: Lesson07OpenRouterAppDependencies;
}

export interface Lesson08OpenRouterRuntimeOptions extends Lesson07OpenRouterRuntimeOptions {
  onReportModelCall?: (metadata: OpenRouterReportModelCallMetadata) => void;
}

export type Lesson07OpenRouterEnvironment = Environment;

export async function createLesson04Runtime(
  environment: Environment,
  options: Lesson04RuntimeOptions = {},
): Promise<Lesson04Runtime> {
  const openai = new OpenAI({
    apiKey: environment.OPENROUTER_API_KEY,
    baseURL: environment.OPENROUTER_BASE_URL,
    timeout: environment.OPENROUTER_TIMEOUT_MS,
    maxRetries: 0,
    defaultHeaders: {
      "HTTP-Referer": environment.OPENROUTER_HTTP_REFERER,
      "X-Title": environment.OPENROUTER_APP_TITLE,
    },
  });
  const mainModel = resolveModel("main", environment);
  const ai = new OpenRouterDocumentAi(openai, {
    fastModel: resolveModel("fast", environment),
    mainModel,
    maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
    reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
  });
  const currencyChatClient = new OpenAIChatCompletionsClient(openai, {
    modelName: mainModel,
    maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
    reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
  });
  const toolAgent = new ChatCompletionsToolCallingAgent(
    currencyChatClient,
    new EducationalRateProvider(),
  );
  const moduleDirectory = dirname(fileURLToPath(import.meta.url));
  const allowedDirectory = resolve(moduleDirectory, options.allowedDirectory ?? "../sandbox");
  const createMcpClient = options.createFilesystemMcpClient ?? connectFilesystemMcp;
  const mcpClient = await createMcpClient(allowedDirectory);

  try {
    const mcpChatClient = new OpenAIMcpChatCompletionsClient(openai, {
      modelName: mainModel,
      maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
      reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
    });
    const mcpAgent = new McpWebSearchAgent(mcpChatClient, mcpClient);
    let closed = false;

    return {
      openai,
      dependencies: {
        ai,
        toolAgent,
        mcpAgent,
      },
      close: async () => {
        if (closed) {
          return;
        }

        closed = true;
        await mcpClient.close();
      },
    };
  } catch {
    await mcpClient.close().catch(() => undefined);
    throw new Error("Не вдалося налаштувати локальний MCP runtime.");
  }
}

export async function createLesson05Runtime(
  environment: Environment,
  options: Lesson05OpenRouterRuntimeOptions = {},
): Promise<Lesson05OpenRouterRuntime> {
  const lesson04Runtime = await createLesson04Runtime(environment, {
    ...(options.allowedDirectory === undefined
      ? {}
      : { allowedDirectory: options.allowedDirectory }),
    ...(options.createFilesystemMcpClient === undefined
      ? {}
      : { createFilesystemMcpClient: options.createFilesystemMcpClient }),
  });

  try {
    const moduleDirectory = dirname(fileURLToPath(import.meta.url));
    const userFactsPath =
      options.userFactsPath ?? resolve(moduleDirectory, "../data", "user-memory.json");
    const conversationHistoryPath =
      options.conversationHistoryPath ??
      resolve(moduleDirectory, "../data", "conversation-history.json");
    const conversationClient = new OpenRouterConversationChatClient(
      lesson04Runtime.openai,
      {
        modelName: resolveModel("main", environment),
        maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
        reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
      },
      new JsonUserFactStore(userFactsPath),
    );
    const conversationManager = new ConversationManager(
      conversationClient,
      new JsonConversationHistoryStore(conversationHistoryPath),
      options.maxHistoryTurns === undefined ? {} : { maxHistoryTurns: options.maxHistoryTurns },
    );

    return {
      openai: lesson04Runtime.openai,
      dependencies: {
        ...lesson04Runtime.dependencies,
        conversationManager,
      },
      conversationManager,
      close: lesson04Runtime.close,
    };
  } catch (error: unknown) {
    await lesson04Runtime.close().catch(() => undefined);
    throw error;
  }
}

export async function createLesson07OpenRouterRuntime(
  environment: Lesson07OpenRouterEnvironment,
  options: Lesson07OpenRouterRuntimeOptions = {},
): Promise<Lesson07OpenRouterRuntime> {
  const {
    trace,
    onModelTurn,
    agentModelConfiguration = loadAgentModelConfiguration({
      OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
    }),
    ...memoryOptions
  } = options;
  const lesson05Runtime = await createLesson05Runtime(environment, memoryOptions);

  try {
    const retriever = new Retriever(preparedIndex, new PreparedIndexQueryEmbedder());
    const ragAssistant = new RagAssistant(retriever, lesson05Runtime.conversationManager);
    const knowledgeTool = new CourseKnowledgeTool(retriever);
    const modelClient = new OpenRouterResponsesAgentModel(
      lesson05Runtime.openai,
      {
        modelName: agentModelConfiguration.model,
        maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
        reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
        ...(onModelTurn === undefined ? {} : { onTurn: onModelTurn }),
      },
      [knowledgeTool.definition],
    );
    const agentLoop = new AgentLoop(
      modelClient,
      [knowledgeTool],
      trace === undefined ? {} : { trace },
    );

    return {
      openai: lesson05Runtime.openai,
      dependencies: {
        ...lesson05Runtime.dependencies,
        ragAssistant,
        agentLoop,
      },
      agentModelConfiguration,
      close: lesson05Runtime.close,
    };
  } catch (error) {
    await lesson05Runtime.close();
    throw error;
  }
}

export async function createLesson08OpenRouterRuntime(
  environment: Lesson07OpenRouterEnvironment,
  options: Lesson08OpenRouterRuntimeOptions = {},
): Promise<Lesson08OpenRouterRuntime> {
  const { onReportModelCall, ...lesson07Options } = options;
  const lesson07Runtime = await createLesson07OpenRouterRuntime(environment, lesson07Options);

  try {
    const workerOptions = {
      modelName: lesson07Runtime.agentModelConfiguration.model,
      maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
      reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
      ...(onReportModelCall === undefined ? {} : { onModelCall: onReportModelCall }),
    };
    const reportWorkflow = new ReportWorkflow(
      new OpenRouterResearchWorker(lesson07Runtime.openai, workerOptions),
      new OpenRouterWriterWorker(lesson07Runtime.openai, workerOptions),
      new OpenRouterReviewerWorker(lesson07Runtime.openai, workerOptions),
    );

    return {
      ...lesson07Runtime,
      dependencies: {
        ...lesson07Runtime.dependencies,
        reportWorkflow,
      },
    };
  } catch (error: unknown) {
    await lesson07Runtime.close().catch(() => undefined);
    throw error;
  }
}

export async function createLesson09OpenRouterRuntime(
  environment: Environment,
  options: Lesson08OpenRouterRuntimeOptions = {},
): Promise<Lesson09OpenRouterRuntime> {
  const lesson08Runtime = await createLesson08OpenRouterRuntime(environment, options);

  try {
    const modelName = lesson08Runtime.agentModelConfiguration.model;
    const model = new OpenAIResponsesModel(lesson08Runtime.openai, modelName);
    const reportWorkflow = lesson08Runtime.dependencies.reportWorkflow;
    if (reportWorkflow === undefined) {
      throw new Error("Lesson 08 Report Workflow dependency відсутня в runtime.");
    }

    const reportAgent = new AgentsSdkReportService({
      reportWorkflow,
      model,
      reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
      maxOutputTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
    });

    return {
      ...lesson08Runtime,
      dependencies: {
        ...lesson08Runtime.dependencies,
        reportAgent,
      },
      agentsModelConfiguration: {
        source: REPORT_MODEL_SOURCE,
        model: modelName,
        reasoningEffort: environment.OPENROUTER_REASONING_EFFORT,
      },
    };
  } catch (error) {
    await lesson08Runtime.close();
    throw error;
  }
}
