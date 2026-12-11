import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evaluateAgentsSdkCases } from "../evals/evaluate-agents-sdk.js";
import {
  LIVE_CANONICAL_TOPIC,
  LiveSyntheticReportWorkflow,
  formatLiveErrorMessage,
  matchesLiveRequestedTopic,
  matchesSemanticTopic,
  sanitizeLiveErrorMessage,
} from "../evals/run-agents-sdk-live.js";

describe("Agents SDK offline evals", () => {
  it("проходить усі recorded сценарії без мережевих запитів", async () => {
    const results = await evaluateAgentsSdkCases();

    expect(results).toHaveLength(6);
    expect(results.every((result) => result.passed)).toBe(true);
  });
});

describe("semantic topic matcher", () => {
  it("приймає літеральний AI у навчанні", () => {
    expect(matchesSemanticTopic("AI у навчанні L09_CTX_PROOF")).toBe(true);
    expect(matchesSemanticTopic("ai у навчанні")).toBe(true);
  });

  it("приймає парафраз штучного інтелекту в навчанні", () => {
    expect(matchesSemanticTopic("використання штучного інтелекту в навчанні L09_CTX_PROOF")).toBe(
      true,
    );
    expect(matchesSemanticTopic("ВИКОРИСТАННЯ ШТУЧНОГО ІНТЕЛЕКТУ В НАВЧАННІ")).toBe(true);
  });

  it("відхиляє непов'язану тему", () => {
    expect(matchesSemanticTopic("погода в Києві")).toBe(false);
    expect(matchesSemanticTopic("квантова фізика")).toBe(false);
  });
});

describe("live synthetic workflow canonicalization", () => {
  it("каналізує довільну тему інструмента до фіксованого маркера і рахує один виклик", async () => {
    const variedTopics = [
      "штучний інтелект у навчанні",
      "AI у навчанні з іншими словами",
      "квантова фізика для дітей",
      "довільна тема 123",
    ];

    for (const topic of variedTopics) {
      const workflow = new LiveSyntheticReportWorkflow();
      const result = await workflow.run(topic);
      expect(result.topic).toBe(LIVE_CANONICAL_TOPIC);
      expect(result.topic).toBe("AI у навчанні L09_CTX_PROOF");
      expect(result.topic).toContain("L09_CTX_PROOF");
      expect(workflow.callCount).toBe(1);
      expect(workflow.receivedTopics).toEqual([topic]);
    }
  });

  it("повторні виклики завжди повертають канонічну тему і накопичують лічильник", async () => {
    const workflow = new LiveSyntheticReportWorkflow();
    const first = await workflow.run("перша тема");
    const second = await workflow.run("друга тема з іншим формулюванням");
    expect(first.topic).toBe(LIVE_CANONICAL_TOPIC);
    expect(second.topic).toBe(LIVE_CANONICAL_TOPIC);
    expect(workflow.callCount).toBe(2);
    expect(workflow.receivedTopics).toEqual(["перша тема", "друга тема з іншим формулюванням"]);
  });

  it("окремо перевіряє релевантність фактичного tool argument", () => {
    expect(matchesLiveRequestedTopic("L09_CTX_PROOF")).toBe(true);
    expect(matchesLiveRequestedTopic("штучний інтелект у навчанні")).toBe(true);
    expect(matchesLiveRequestedTopic("квантова фізика для дітей")).toBe(false);
  });
});

describe("live error sanitization", () => {
  it("форматує помилку з секретом без витоку секрету чи стеку", () => {
    const secret = "sk-live_secret_12345678";
    const error = new Error(`boom ${secret} OPENAI_API_KEY=${secret} OPENROUTER_API_KEY=${secret}`);
    error.stack = `Error: boom ${secret}\n    at someFunction (file.ts:10:5)\n    at stack with ${secret}`;
    const formatted = formatLiveErrorMessage(error);
    expect(formatted).not.toContain(secret);
    expect(formatted).not.toContain("sk-live");
    expect(formatted).not.toContain("OPENAI_API_KEY");
    expect(formatted).not.toContain("OPENROUTER_API_KEY");
    expect(formatted).not.toContain("at someFunction");
    expect(formatted).not.toContain("file.ts");
    expect(formatted).toContain("[REDACTED]");
  });

  it("санітизує об'єкт помилки з секретними властивостями без витоку", () => {
    const secret = "sk-or-v1-abcdef12345678";
    const errorObj = {
      message: `failed ${secret}`,
      apiKey: secret,
      stack: `stack ${secret}\n    at hidden`,
    };
    const formatted = formatLiveErrorMessage(errorObj as unknown as Error);
    expect(formatted).not.toContain(secret);
    expect(formatted).not.toContain("sk-or");
    expect(formatted).not.toContain("stack");
    expect(formatted).not.toContain("at hidden");
  });

  it("не серіалізує невідомий error object без текстового message", () => {
    const secret = "sk-or-v1-objectsecret12345678";
    const formatted = formatLiveErrorMessage({ apiKey: secret, stack: `at hidden ${secret}` });
    expect(formatted).toBe("Live run failed");
    expect(formatted).not.toContain(secret);
  });

  it("sanitizeLiveErrorMessage видаляє секрети і не повертає стек", () => {
    const raw = `error OPENAI_API_KEY=sk-test12345678 and sk-anotherSecret123\n at foo`;
    const sanitized = sanitizeLiveErrorMessage(raw);
    expect(sanitized).not.toContain("sk-test");
    expect(sanitized).not.toContain("sk-another");
    expect(sanitized).not.toContain("OPENAI_API_KEY");
    expect(sanitized).not.toContain("at foo");
    expect(sanitized).toContain("[REDACTED]");
  });
});

const entrypointMocks = vi.hoisted(() => ({
  loadRepositoryEnvFile: vi.fn(),
  loadEnvironment: vi.fn(),
  createRuntime: vi.fn(),
  Service: vi.fn(),
}));

const originalArgv = [...process.argv];
const originalExitCode = process.exitCode;

function mockLiveEntrypointDependencies(): void {
  vi.doMock("../src/config/env.js", () => ({
    loadRepositoryEnvFile: entrypointMocks.loadRepositoryEnvFile,
    loadEnvironment: entrypointMocks.loadEnvironment,
  }));
  vi.doMock("../src/runtime.js", () => ({
    createLesson09OpenRouterRuntime: entrypointMocks.createRuntime,
    REPORT_MODEL_SOURCE: "test runtime",
  }));
  vi.doMock("@openai/agents", () => ({
    OpenAIResponsesModel: class MockOpenAIResponsesModel {},
  }));
  vi.doMock("../src/services/agents-sdk-report.js", () => ({
    AgentsSdkReportService: entrypointMocks.Service,
  }));
}

function configureFailedOfflineScenario(): void {
  entrypointMocks.loadEnvironment.mockReturnValue({
    OPENROUTER_REASONING_EFFORT: "low",
    OPENROUTER_MAX_OUTPUT_TOKENS: 100,
  });
  entrypointMocks.createRuntime.mockResolvedValue({
    agentsModelConfiguration: { model: "offline-test-model" },
    openai: { responses: { create: vi.fn() } },
    close: vi.fn(),
  });

  const metrics = { inputTokens: 2, outputTokens: 1, modelCallCount: 0, durationMs: 1 };
  const completed = {
    status: "completed",
    published: true,
    finalOutput: "AI у навчанні L09_CTX_PROOF",
    metrics,
    lastAgent: "report_specialist",
  };
  const followUp = {
    status: "completed",
    finalOutput: "AI у навчанні L09_CTX_PROOF",
    metrics,
    lastAgent: "report_router",
  };
  entrypointMocks.Service.mockImplementation(function MockService() {
    let startCount = 0;
    return {
      start: vi.fn(async () => {
        startCount += 1;
        return startCount === 1
          ? {
              status: "approval_required",
              runId: "offline-run",
              lastAgent: "report_specialist",
              approvals: [{ toolName: "publish_report" }],
            }
          : followUp;
      }),
      decide: vi.fn(async () => completed),
    };
  });
}

describe("live entrypoint", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
  });

  afterEach(() => {
    process.argv = [...originalArgv];
    process.exitCode = originalExitCode;
    vi.restoreAllMocks();
    vi.resetAllMocks();
    vi.resetModules();
    vi.doUnmock("../src/config/env.js");
    vi.doUnmock("../src/runtime.js");
    vi.doUnmock("@openai/agents");
    vi.doUnmock("../src/services/agents-sdk-report.js");
    vi.doUnmock("../evals/run-agents-sdk-live.js");
  });

  it("runs once for its actual filename and sanitizes failures", async () => {
    process.argv[1] = "C:/offline/lesson/evals/run-agents-sdk-live.ts";
    mockLiveEntrypointDependencies();
    entrypointMocks.loadEnvironment.mockImplementation(() => {
      throw new Error("OPENROUTER_API_KEY=sk-test-secret-value");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await import("../evals/run-agents-sdk-live.js");

    expect(entrypointMocks.loadRepositoryEnvFile).toHaveBeenCalledTimes(1);
    expect(entrypointMocks.loadEnvironment).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(1);
    expect(error).toHaveBeenCalledWith("[REDACTED]");
    expect(error.mock.calls.flat().join(" ")).not.toContain("sk-test-secret-value");
  });

  it("does not run the scenario when imported by another module", async () => {
    process.argv[1] = "C:/offline/lesson/tests/other.test.ts";
    mockLiveEntrypointDependencies();

    await import("../evals/run-agents-sdk-live.js");

    expect(entrypointMocks.loadRepositoryEnvFile).not.toHaveBeenCalled();
    expect(entrypointMocks.loadEnvironment).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(originalExitCode);
  });

  it("lets the demo invoke the scenario exactly once", async () => {
    process.argv[1] = "C:/offline/lesson/src/demo-agents-sdk.ts";
    const runLiveScenario = vi.fn(async () => ({ passed: true, modelCalls: [] }));
    vi.doMock("../evals/run-agents-sdk-live.js", () => ({ runLiveScenario }));

    await import("../src/demo-agents-sdk.js");

    expect(runLiveScenario).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(originalExitCode);
  });

  it("sets a failing exit code when the scenario returns passed=false", async () => {
    process.argv[1] = "C:/offline/lesson/evals/run-agents-sdk-live.ts";
    mockLiveEntrypointDependencies();
    configureFailedOfflineScenario();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await import("../evals/run-agents-sdk-live.js");

    expect(entrypointMocks.loadRepositoryEnvFile).toHaveBeenCalledTimes(1);
    expect(entrypointMocks.Service).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(1);
    expect(error).not.toHaveBeenCalled();
    expect(log.mock.calls.flat().join(" ")).toContain("FAIL Lesson 09 OpenRouter live Agents SDK");
  });
});
