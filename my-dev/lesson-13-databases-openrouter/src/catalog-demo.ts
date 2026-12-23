import { ChatOpenAI } from "@langchain/openai";
import { FakeToolCallingModel } from "langchain";
import { InMemorySecurityAuditLog } from "./security.js";
import { loadEnvironment, loadRepositoryEnvFile } from "./config/env.js";
import { resolveEvaluationModels, type ModelConfiguration } from "./model-contract.js";
import { SecuredCatalogAgent } from "./catalog-agent.js";
import { PostgresCatalogRepository } from "./catalog-repository.js";
import {
  closeCatalogPools,
  createCatalogPools,
  verifyCatalogConnections,
} from "./catalog-database.js";
import { readLesson13DatabaseEnv } from "./catalog-database-env.js";
import { OpenRouterEmbeddingProvider } from "./catalog-embeddings.js";
import { DeterministicEmbeddingProvider } from "./testing/deterministic-embeddings.js";
import {
  createOpenRouterAgentPool,
  createOpenRouterPostgresSaver,
  createOpenRouterThreadLockPool,
  LESSON13_OPENROUTER_CHECKPOINT_SCHEMAS,
  OPENROUTER_AGENT_CHECKPOINT_SCHEMAS,
  verifyOpenRouterAgentRuntimeAccess,
} from "./agent-runtime.js";
import { PostgresCatalogApprovalStore } from "./approval-store.js";
import { PostgresThreadLock } from "./thread-lock.js";

const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--live") || args.length > 1) {
  throw new Error("Використання: catalog-demo.ts [--live].");
}

const live = args.includes("--live");
loadRepositoryEnvFile();
const database = readLesson13DatabaseEnv();
const pools = createCatalogPools({
  adminUrl: database.LESSON13_OPENROUTER_ADMIN_DATABASE_URL,
  readUrl: database.LESSON13_OPENROUTER_READ_DATABASE_URL,
  writeUrl: database.LESSON13_OPENROUTER_WRITE_DATABASE_URL,
});
const agentPool = createOpenRouterAgentPool(database.LESSON13_OPENROUTER_AGENT_DATABASE_URL);
const threadLockPool = createOpenRouterThreadLockPool(
  database.LESSON13_OPENROUTER_AGENT_DATABASE_URL,
);

try {
  const connections = await verifyCatalogConnections(pools);
  await verifyOpenRouterAgentRuntimeAccess(agentPool, LESSON13_OPENROUTER_CHECKPOINT_SCHEMAS);
  const auditLog = new InMemorySecurityAuditLog();
  const embeddingProvider = live
    ? createLiveEmbeddingProvider()
    : new DeterministicEmbeddingProvider();
  const model = live ? createLiveModel() : createDeterministicModel();
  const agent = new SecuredCatalogAgent({
    model,
    repository: new PostgresCatalogRepository(pools.readPool, pools.writePool),
    embeddingProvider,
    auditLog,
    checkpointer: createOpenRouterPostgresSaver(
      agentPool,
      OPENROUTER_AGENT_CHECKPOINT_SCHEMAS.catalog,
    ),
    approvalStore: new PostgresCatalogApprovalStore(agentPool, "lesson13-openrouter-catalog"),
    threadLock: new PostgresThreadLock(threadLockPool, "lesson13-openrouter-catalog"),
  });
  const result = await agent.start("Покажи доступний одяг у каталозі.", {
    threadId: `lesson-13-catalog-demo-${Date.now()}`,
    authContext: {
      actorUserId: "user-demo",
      tenantId: "tenant-alpha",
      permissions: ["catalog:read"],
    },
  });

  console.info({ mode: live ? "live" : "offline", database: connections, result });
  console.info(auditLog.events);
} finally {
  await Promise.all([closeCatalogPools(pools), agentPool.end(), threadLockPool.end()]);
}

function createDeterministicModel(): FakeToolCallingModel {
  return new FakeToolCallingModel({
    toolCalls: [
      [
        {
          name: "get_products_by_category",
          args: { category: "Одяг", limit: 5 },
          id: "catalog-demo-read",
        },
      ],
      [],
    ],
  });
}

function createLiveModel(): ChatOpenAI {
  const environment = loadEnvironment(process.env);
  const main = resolveEvaluationModels(environment).find(
    (configuration) => configuration.id === "main",
  );

  if (main === undefined) {
    throw new Error("MAIN model configuration відсутня.");
  }

  return new ChatOpenAI({
    apiKey: environment.OPENROUTER_API_KEY,
    model: main.model,
    temperature: 0,
    maxTokens: environment.OPENROUTER_MAX_OUTPUT_TOKENS,
    timeout: environment.OPENROUTER_TIMEOUT_MS,
    maxRetries: 0,
    configuration: {
      baseURL: environment.OPENROUTER_BASE_URL,
      defaultHeaders: {
        "HTTP-Referer": environment.OPENROUTER_HTTP_REFERER,
        "X-Title": environment.OPENROUTER_APP_TITLE,
      },
    },
    modelKwargs: modelRoutingOptions(main),
  });
}

function modelRoutingOptions(configuration: ModelConfiguration): Record<string, unknown> {
  return {
    provider: { sort: configuration.providerSort },
    prompt_cache_key: configuration.promptCacheKey,
  };
}

function createLiveEmbeddingProvider(): OpenRouterEmbeddingProvider {
  const environment = loadEnvironment(process.env);
  return new OpenRouterEmbeddingProvider({
    apiKey: environment.OPENROUTER_API_KEY,
    baseURL: environment.OPENROUTER_BASE_URL,
    httpReferer: environment.OPENROUTER_HTTP_REFERER,
    appTitle: environment.OPENROUTER_APP_TITLE,
    timeoutMs: environment.OPENROUTER_TIMEOUT_MS,
    maxRetries: 0,
  });
}
