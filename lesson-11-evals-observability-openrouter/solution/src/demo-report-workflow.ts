import { pathToFileURL } from "node:url";
import { loadEnvironment, loadRepositoryEnvFile } from "./config/env.js";
import { createLesson08OpenRouterRuntime } from "./runtime.js";

async function main(): Promise<void> {
  loadRepositoryEnvFile();
  const environment = loadEnvironment(process.env);
  const runtime = await createLesson08OpenRouterRuntime(environment, {
    trace: (event) => console.log(JSON.stringify(event)),
    onReportModelCall: (event) => console.log(JSON.stringify(event)),
  });

  try {
    const topic = process.argv.slice(2).join(" ").trim() || "AI у навчанні";
    const result = await runtime.dependencies.reportWorkflow!.run(topic);
    console.log(`Model: ${runtime.agentModelConfiguration.model}`);
    console.log(`Status: ${result.status}`);
    console.log(result.text);
    console.log(JSON.stringify(result.metrics, null, 2));
  } finally {
    await runtime.close();
  }
}

function isDirectExecution(): boolean {
  const entrypoint = process.argv[1];
  if (entrypoint === undefined) return false;
  const expected = pathToFileURL(entrypoint).href;
  const actual = new URL(import.meta.url);
  actual.search = "";
  actual.hash = "";
  return process.platform === "win32"
    ? actual.href.toLocaleLowerCase("en-US") === expected.toLocaleLowerCase("en-US")
    : actual.href === expected;
}

if (isDirectExecution()) {
  void main().catch((error: unknown) => {
    console.error("Report Workflow demo failed.", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    process.exitCode = 1;
  });
}
