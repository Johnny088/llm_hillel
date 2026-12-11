// import { createServer, type Server } from "node:http";
// import { pathToFileURL } from "node:url";
// import { createApp } from "./app.js";
// import { loadEnvironment, loadRepositoryEnvFile } from "./config/env.js";
// import type { Environment } from "./config/env.js";
// import { createLesson04Runtime } from "./runtime.js";
// import { createLesson05Runtime } from "./runtime.js";
// import {
//   createLesson07OpenRouterRuntime,
//   createLesson08OpenRouterRuntime,
//   type Lesson04Runtime,
//   type Lesson05OpenRouterRuntime,
//   type Lesson07OpenRouterEnvironment,
//   type Lesson07OpenRouterRuntime,
//   type Lesson07OpenRouterRuntimeOptions,
//   type Lesson08OpenRouterRuntime,
//   type Lesson08OpenRouterRuntimeOptions,
// } from "./runtime.js";
// import { loadAgentModelConfiguration } from "./config/agent-model.js";
// import { preparedIndex, PreparedIndexQueryEmbedder } from "../data/prepared-index.js";
// import { RagAssistant, Retriever } from "./services/rag-assistant.js";

// export interface Lesson04ServerHandle {
//   server: Server;
//   close(): Promise<void>;
// }

// export type Lesson05ServerHandle = Lesson04ServerHandle;
// export type Lesson07ServerHandle = Lesson04ServerHandle;
// export type Lesson08ServerHandle = Lesson04ServerHandle;

// type RuntimeFactory = (environment: Environment) => Promise<Lesson04Runtime>;

// export async function startLesson04Server(
//   environment: Environment,
//   createRuntime: RuntimeFactory = createLesson04Runtime,
// ): Promise<Lesson04ServerHandle> {
//   const runtime = await createRuntime(environment);
//   const server = createServer(createApp(runtime.dependencies));
//   let startupErrorHandler: ((error: Error) => void) | undefined;

//   try {
//     const listening = new Promise<void>((resolve, reject) => {
//       startupErrorHandler = reject;
//       server.once("listening", resolve);
//       server.once("error", startupErrorHandler);
//     });

//     server.listen(environment.PORT);
//     await listening;
//   } catch (error: unknown) {
//     if (startupErrorHandler) {
//       server.off("error", startupErrorHandler);
//     }

//     await closeHttpServer(server).catch(() => undefined);
//     await runtime.close().catch(() => undefined);
//     const errorCode =
//       typeof error === "object" && error !== null && "code" in error
//         ? String(error.code)
//         : undefined;

//     if (errorCode === "EADDRINUSE") {
//       throw new Error(`Порт ${environment.PORT} уже зайнятий іншим процесом.`);
//     }

//     throw new Error("Не вдалося запустити HTTP сервер.");
//   }

//   if (startupErrorHandler) {
//     server.off("error", startupErrorHandler);
//   }

//   let closePromise: Promise<void> | undefined;
//   const close = (): Promise<void> => {
//     closePromise ??= (async () => {
//       const failures: unknown[] = [];

//       try {
//         await closeHttpServer(server);
//       } catch (error: unknown) {
//         failures.push(error);
//       }

//       try {
//         await runtime.close();
//       } catch (error: unknown) {
//         failures.push(error);
//       }

//       if (failures.length > 0) {
//         throw new Error("Не вдалося коректно закрити Lesson 04 runtime.");
//       }
//     })();

//     return closePromise;
//   };

//   server.on("error", (error: unknown) => {
//     console.error("Помилка HTTP сервера.", {
//       errorName: error instanceof Error ? error.name : "UnknownError",
//     });
//     process.exitCode = 1;
//     void close().catch(() => {
//       process.exitCode = 1;
//     });
//   });

//   return { server, close };
// }

// export function startLesson05Server(
//   environment: Environment,
//   createRuntime: (
//     environment: Environment,
//   ) => Promise<Lesson05OpenRouterRuntime> = createLesson05Runtime,
// ): Promise<Lesson05ServerHandle> {
//   return startLesson04Server(environment, createRuntime);
// }

// export function startLesson06Server(
//   environment: Environment,
//   createRuntime: (
//     environment: Environment,
//   ) => Promise<Lesson05OpenRouterRuntime> = createLesson05Runtime,
// ): Promise<Lesson05ServerHandle> {
//   return startLesson04Server(environment, async (runtimeEnvironment): Promise<Lesson04Runtime> => {
//     const runtime = await createRuntime(runtimeEnvironment);
//     const ragAssistant = new RagAssistant(
//       new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()),
//       runtime.conversationManager,
//     );
//     const lesson06Runtime = {
//       ...runtime,
//       dependencies: {
//         ...runtime.dependencies,
//         ragAssistant,
//       },
//     };

//     return lesson06Runtime as Lesson04Runtime;
//   });
// }

// type Lesson07RuntimeFactory = (
//   environment: Lesson07OpenRouterEnvironment,
//   options?: Lesson07OpenRouterRuntimeOptions,
// ) => Promise<Lesson07OpenRouterRuntime>;

// export function startLesson07Server(
//   environment: Lesson07OpenRouterEnvironment,
//   createRuntime: Lesson07RuntimeFactory = createLesson07OpenRouterRuntime,
//   options: Lesson07OpenRouterRuntimeOptions = {},
// ): Promise<Lesson07ServerHandle> {
//   const agentModelConfiguration =
//     options.agentModelConfiguration ??
//     loadAgentModelConfiguration({
//       OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
//     });

//   return startLesson04Server(environment, (runtimeEnvironment) =>
//     createRuntime(runtimeEnvironment, {
//       ...options,
//       agentModelConfiguration,
//     }),
//   );
// }

// type Lesson08RuntimeFactory = (
//   environment: Lesson07OpenRouterEnvironment,
//   options?: Lesson08OpenRouterRuntimeOptions,
// ) => Promise<Lesson08OpenRouterRuntime>;

// export function startLesson08Server(
//   environment: Lesson07OpenRouterEnvironment,
//   createRuntime: Lesson08RuntimeFactory = createLesson08OpenRouterRuntime,
//   options: Lesson08OpenRouterRuntimeOptions = {},
// ): Promise<Lesson08ServerHandle> {
//   const agentModelConfiguration =
//     options.agentModelConfiguration ??
//     loadAgentModelConfiguration({
//       OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
//     });

//   return startLesson04Server(environment, (runtimeEnvironment) =>
//     createRuntime(runtimeEnvironment, {
//       ...options,
//       agentModelConfiguration,
//     }),
//   );
// }

// async function closeHttpServer(server: Server): Promise<void> {
//   if (!server.listening) {
//     return;
//   }

//   await new Promise<void>((resolve, reject) => {
//     server.close((error) => {
//       if (error) {
//         reject(error);
//       } else {
//         resolve();
//       }
//     });
//     server.closeAllConnections();
//   });
// }

// async function main(): Promise<void> {
//   loadRepositoryEnvFile();
//   const environment = loadEnvironment(process.env);
//   const handle = await startLesson08Server(environment, createLesson08OpenRouterRuntime, {
//     agentModelConfiguration: loadAgentModelConfiguration(process.env),
//     trace: (event) => {
//       console.log(JSON.stringify(event));
//     },
//   });

//   console.log(
//     `Report Workflow, Document, Tool, MCP, Memory, RAG та Agent Loop (OpenRouter) API працює на http://localhost:${environment.PORT}`,
//   );

//   const shutdown = (): void => {
//     void handle.close().catch((error: unknown) => {
//       console.error("Не вдалося коректно закрити Lesson 08 runtime.", {
//         errorName: error instanceof Error ? error.name : "UnknownError",
//       });
//       process.exitCode = 1;
//     });
//   };

//   process.once("SIGINT", shutdown);
//   process.once("SIGTERM", shutdown);
// }

// function isDirectExecution(): boolean {
//   const entrypoint = process.argv[1];
//   if (entrypoint === undefined) return false;
//   const expectedUrl = pathToFileURL(entrypoint).href;
//   const moduleUrl = new URL(import.meta.url);
//   moduleUrl.search = "";
//   moduleUrl.hash = "";

//   return process.platform === "win32"
//     ? moduleUrl.href.toLocaleLowerCase("en-US") === expectedUrl.toLocaleLowerCase("en-US")
//     : moduleUrl.href === expectedUrl;
// }

// if (isDirectExecution()) {
//   void main().catch((error: unknown) => {
//     console.error("Не вдалося запустити сервер.", {
//       errorName: error instanceof Error ? error.name : "UnknownError",
//     });
//     process.exitCode = 1;
//   });
// }

import { createServer, type Server } from "node:http";
import { pathToFileURL } from "node:url";
import { createApp } from "./app.js";
import { loadEnvironment, loadRepositoryEnvFile } from "./config/env.js";
import type { Environment } from "./config/env.js";
import { createLesson04Runtime } from "./runtime.js";
import { createLesson05Runtime } from "./runtime.js";
import {
  createLesson07OpenRouterRuntime,
  createLesson08OpenRouterRuntime,
  createLesson09OpenRouterRuntime,
  type Lesson04Runtime,
  type Lesson05OpenRouterRuntime,
  type Lesson07OpenRouterEnvironment,
  type Lesson07OpenRouterRuntime,
  type Lesson07OpenRouterRuntimeOptions,
  type Lesson08OpenRouterRuntime,
  type Lesson08OpenRouterRuntimeOptions,
  type Lesson09OpenRouterRuntime,
} from "./runtime.js";
import { loadAgentModelConfiguration } from "./config/agent-model.js";
import { preparedIndex, PreparedIndexQueryEmbedder } from "../data/prepared-index.js";
import { RagAssistant, Retriever } from "./services/rag-assistant.js";

export interface Lesson04ServerHandle {
  server: Server;
  close(): Promise<void>;
}

export type Lesson05ServerHandle = Lesson04ServerHandle;
export type Lesson07ServerHandle = Lesson04ServerHandle;
export type Lesson08ServerHandle = Lesson04ServerHandle;
export type Lesson09ServerHandle = Lesson04ServerHandle;

type RuntimeFactory = (environment: Environment) => Promise<Lesson04Runtime>;

export async function startLesson04Server(
  environment: Environment,
  createRuntime: RuntimeFactory = createLesson04Runtime,
): Promise<Lesson04ServerHandle> {
  const runtime = await createRuntime(environment);
  const server = createServer(createApp(runtime.dependencies));
  let startupErrorHandler: ((error: Error) => void) | undefined;

  try {
    const listening = new Promise<void>((resolve, reject) => {
      startupErrorHandler = reject;
      server.once("listening", resolve);
      server.once("error", startupErrorHandler);
    });

    server.listen(environment.PORT);
    await listening;
  } catch (error: unknown) {
    if (startupErrorHandler) {
      server.off("error", startupErrorHandler);
    }

    await closeHttpServer(server).catch(() => undefined);
    await runtime.close().catch(() => undefined);
    const errorCode =
      typeof error === "object" && error !== null && "code" in error
        ? String(error.code)
        : undefined;

    if (errorCode === "EADDRINUSE") {
      throw new Error(`Порт ${environment.PORT} уже зайнятий іншим процесом.`);
    }

    throw new Error("Не вдалося запустити HTTP сервер.");
  }

  if (startupErrorHandler) {
    server.off("error", startupErrorHandler);
  }

  let closePromise: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closePromise ??= (async () => {
      const failures: unknown[] = [];

      try {
        await closeHttpServer(server);
      } catch (error: unknown) {
        failures.push(error);
      }

      try {
        await runtime.close();
      } catch (error: unknown) {
        failures.push(error);
      }

      if (failures.length > 0) {
        throw new Error("Не вдалося коректно закрити Lesson 04 runtime.");
      }
    })();

    return closePromise;
  };

  server.on("error", (error: unknown) => {
    console.error("Помилка HTTP сервера.", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    process.exitCode = 1;
    void close().catch(() => {
      process.exitCode = 1;
    });
  });

  return { server, close };
}

export function startLesson05Server(
  environment: Environment,
  createRuntime: (
    environment: Environment,
  ) => Promise<Lesson05OpenRouterRuntime> = createLesson05Runtime,
): Promise<Lesson05ServerHandle> {
  return startLesson04Server(environment, createRuntime);
}

export function startLesson06Server(
  environment: Environment,
  createRuntime: (
    environment: Environment,
  ) => Promise<Lesson05OpenRouterRuntime> = createLesson05Runtime,
): Promise<Lesson05ServerHandle> {
  return startLesson04Server(environment, async (runtimeEnvironment): Promise<Lesson04Runtime> => {
    const runtime = await createRuntime(runtimeEnvironment);
    const ragAssistant = new RagAssistant(
      new Retriever(preparedIndex, new PreparedIndexQueryEmbedder()),
      runtime.conversationManager,
    );
    const lesson06Runtime = {
      ...runtime,
      dependencies: {
        ...runtime.dependencies,
        ragAssistant,
      },
    };

    return lesson06Runtime as Lesson04Runtime;
  });
}

type Lesson07RuntimeFactory = (
  environment: Lesson07OpenRouterEnvironment,
  options?: Lesson07OpenRouterRuntimeOptions,
) => Promise<Lesson07OpenRouterRuntime>;

export function startLesson07Server(
  environment: Lesson07OpenRouterEnvironment,
  createRuntime: Lesson07RuntimeFactory = createLesson07OpenRouterRuntime,
  options: Lesson07OpenRouterRuntimeOptions = {},
): Promise<Lesson07ServerHandle> {
  const agentModelConfiguration =
    options.agentModelConfiguration ??
    loadAgentModelConfiguration({
      OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
    });

  return startLesson04Server(environment, (runtimeEnvironment) =>
    createRuntime(runtimeEnvironment, {
      ...options,
      agentModelConfiguration,
    }),
  );
}

type Lesson08RuntimeFactory = (
  environment: Lesson07OpenRouterEnvironment,
  options?: Lesson08OpenRouterRuntimeOptions,
) => Promise<Lesson08OpenRouterRuntime>;

export function startLesson08Server(
  environment: Lesson07OpenRouterEnvironment,
  createRuntime: Lesson08RuntimeFactory = createLesson08OpenRouterRuntime,
  options: Lesson08OpenRouterRuntimeOptions = {},
): Promise<Lesson08ServerHandle> {
  const agentModelConfiguration =
    options.agentModelConfiguration ??
    loadAgentModelConfiguration({
      OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
    });

  return startLesson04Server(environment, (runtimeEnvironment) =>
    createRuntime(runtimeEnvironment, {
      ...options,
      agentModelConfiguration,
    }),
  );
}

type Lesson09RuntimeFactory = (
  environment: Lesson07OpenRouterEnvironment,
  options?: Lesson08OpenRouterRuntimeOptions,
) => Promise<Lesson09OpenRouterRuntime>;

export function startLesson09Server(
  environment: Lesson07OpenRouterEnvironment,
  createRuntime: Lesson09RuntimeFactory = createLesson09OpenRouterRuntime,
  options: Lesson08OpenRouterRuntimeOptions = {},
): Promise<Lesson09ServerHandle> {
  const agentModelConfiguration =
    options.agentModelConfiguration ??
    loadAgentModelConfiguration({
      OPENROUTER_MODEL: environment.OPENROUTER_MODEL,
    });

  return startLesson04Server(environment, (runtimeEnvironment) =>
    createRuntime(runtimeEnvironment, {
      ...options,
      agentModelConfiguration,
    }),
  );
}

async function closeHttpServer(server: Server): Promise<void> {
  if (!server.listening) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
    server.closeAllConnections();
  });
}

async function main(): Promise<void> {
  loadRepositoryEnvFile();
  const environment = loadEnvironment(process.env);
  const handle = await startLesson09Server(environment, createLesson09OpenRouterRuntime, {
    agentModelConfiguration: loadAgentModelConfiguration(process.env),
    trace: (event) => {
      console.log(JSON.stringify(event));
    },
  });

  console.log(
    `Report Workflow, Document, Tool, MCP, Memory, RAG, Agent Loop та Agents SDK (OpenRouter) API працює на http://localhost:${environment.PORT}`,
  );

  const shutdown = (): void => {
    void handle.close().catch((error: unknown) => {
      console.error("Не вдалося коректно закрити Lesson 08 runtime.", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      process.exitCode = 1;
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

function isDirectExecution(): boolean {
  const entrypoint = process.argv[1];
  if (entrypoint === undefined) return false;
  const expectedUrl = pathToFileURL(entrypoint).href;
  const moduleUrl = new URL(import.meta.url);
  moduleUrl.search = "";
  moduleUrl.hash = "";

  return process.platform === "win32"
    ? moduleUrl.href.toLocaleLowerCase("en-US") === expectedUrl.toLocaleLowerCase("en-US")
    : moduleUrl.href === expectedUrl;
}

if (isDirectExecution()) {
  void main().catch((error: unknown) => {
    console.error("Не вдалося запустити сервер.", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    process.exitCode = 1;
  });
}
