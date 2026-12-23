import { describe, expect, it, vi } from "vitest";
import type { Environment } from "../src/config/env.js";
import {
  formatLiveErrorMessage,
  runLiveApplicationEval,
  runLiveScenario,
  type LiveHttpRequest,
  type LiveRuntime,
  type OwnedLiveServer,
} from "../evals/live-content-review.js";

const environment: Environment = {
  PORT: 3000,
  OPENROUTER_API_KEY: "test-key",
  OPENROUTER_BASE_URL: "https://openrouter.ai/api/v1",
  OPENROUTER_HTTP_REFERER: "https://example.test/lesson10",
  OPENROUTER_APP_TITLE: "lesson10-test",
  OPENROUTER_MODEL: "~deepseek/deepseek-v4-flash-latest",
  OPENROUTER_REASONING_EFFORT: "low",
  OPENROUTER_TIMEOUT_MS: 30_000,
  OPENROUTER_MAX_OUTPUT_TOKENS: 1_600,
};

describe("Lesson 10 live application eval", () => {
  it("перевіряє HTTP application flow і зберігає фактичні provider metrics", async () => {
    const runtime = createFakeRuntime();
    const request = createPassRequest(runtime);
    const server = createFakeServer();

    const result = await runLiveApplicationEval({
      environment,
      runtime,
      appFactory: () => ({}) as never,
      serverFactory: async () => server,
      request,
      now: monotonicClock(),
    });

    expect(result.passed).toBe(true);
    expect(result.outputOrigin).toBe("live-provider-response");
    expect(result.output).toContain("L10_CTX_PROOF");
    expect(result.summary).toMatchObject({
      initialHttpStatus: 200,
      finalHttpStatus: 200,
      workflowStatus: "completed",
      outcome: "approved",
      attempts: 1,
      hasDiscount: true,
      modelCallCount: 1,
      usage: { inputTokens: 32, outputTokens: 14, totalTokens: 46 },
      costUsd: 0.0002,
    });
    expect(result.model.resolved).toEqual(["deepseek/deepseek-v4-flash-20260215"]);
    expect(server.close).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("не підсумовує відомий usage поверх другого виклику з невідомим usage", async () => {
    const runtime = createFakeRuntime();
    runtime.openai.responses.create = vi
      .fn()
      .mockResolvedValueOnce({
        status: "completed",
        model: "deepseek/deepseek-v4-flash-20260215",
        usage: { input_tokens: 32, output_tokens: 14, total_tokens: 46, cost: 0.0002 },
      })
      .mockResolvedValueOnce({
        status: "completed",
        model: "deepseek/deepseek-v4-flash-20260215",
      }) as typeof runtime.openai.responses.create;
    const request = createRequestSequence(runtime, [
      { status: 200, body: { status: "ok" } },
      { status: 400, body: { error: { code: "INVALID_INPUT" } } },
      {
        status: 202,
        body: {
          status: "approval_required",
          threadId: "thread-usage",
          state: {
            topic: "L10_CTX_PROOF",
            draft: "Чернетка без discount.",
            hasDiscount: false,
            attempts: 1,
            maxAttempts: 2,
            outcome: "awaiting_approval",
          },
        },
        callProvider: true,
      },
      {
        status: 200,
        body: {
          status: "completed",
          threadId: "thread-usage",
          state: {
            topic: "L10_CTX_PROOF",
            draft: "L10_CTX_PROOF: фінальна знижка.",
            hasDiscount: true,
            attempts: 2,
            maxAttempts: 2,
            outcome: "approved",
          },
        },
        callProvider: true,
      },
    ]);

    const result = await runLiveApplicationEval({
      environment,
      runtime,
      appFactory: () => ({}) as never,
      serverFactory: async () => createFakeServer(),
      request,
      now: monotonicClock(),
    });

    expect(result.passed).toBe(true);
    expect(result.summary.modelCallCount).toBe(2);
    expect(result.summary.usage).toBeNull();
    expect(result.summary.costUsd).toBeNull();
  });

  it("повертає FAIL для зламаного semantic contract і не ховає результат за винятком", async () => {
    const runtime = createFakeRuntime();
    const request = createRequestWithWorkflow(runtime, {
      status: 200,
      body: {
        status: "completed",
        threadId: "thread",
        state: {
          topic: "Інша тема",
          draft: "Текст без обов'язкової ознаки.",
          hasDiscount: false,
          attempts: 1,
          maxAttempts: 2,
          outcome: "rejected",
        },
      },
    });

    const result = await runLiveApplicationEval({
      environment,
      runtime,
      appFactory: () => ({}) as never,
      serverFactory: async () => createFakeServer(),
      request,
      now: monotonicClock(),
    });

    expect(result.passed).toBe(false);
    expect(result.checks.find((check) => check.id === "workflow-outcome-approved")?.passed).toBe(
      false,
    );
    expect(result.checks.find((check) => check.id === "workflow-has-discount")?.passed).toBe(false);
  });

  it("підтримує одноразовий resume і фіксує відхилений результат як FAIL", async () => {
    const runtime = createFakeRuntime();
    const request = createRequestSequence(runtime, [
      { status: 200, body: { status: "ok" } },
      { status: 400, body: { error: { code: "INVALID_INPUT" } } },
      {
        status: 202,
        body: {
          status: "approval_required",
          threadId: "thread-reject",
          state: {
            topic: "L10_CTX_PROOF",
            draft: "Чернетка без discount.",
            hasDiscount: false,
            attempts: 1,
            maxAttempts: 2,
            outcome: "awaiting_approval",
          },
        },
        callProvider: true,
      },
      {
        status: 200,
        body: {
          status: "completed",
          threadId: "thread-reject",
          state: {
            topic: "L10_CTX_PROOF",
            draft: "Чернетку відхилено.",
            hasDiscount: false,
            attempts: 1,
            maxAttempts: 2,
            outcome: "rejected",
          },
        },
      },
    ]);

    const result = await runLiveApplicationEval({
      environment,
      runtime,
      appFactory: () => ({}) as never,
      serverFactory: async () => createFakeServer(),
      request,
      approvalDecision: false,
      now: monotonicClock(),
    });

    expect(result.passed).toBe(false);
    expect(result.summary.initialHttpStatus).toBe(202);
    expect(result.summary.finalHttpStatus).toBe(200);
    expect(result.summary.modelCallCount).toBe(1);
    expect(request).toHaveBeenCalledTimes(4);
  });

  it("закриває власний server після помилки HTTP сценарію", async () => {
    const server = createFakeServer();
    const runtime = createFakeRuntime();
    const request = vi.fn<LiveHttpRequest>(async () => {
      throw new Error("provider unavailable");
    });

    const result = await runLiveApplicationEval({
      environment,
      runtime,
      appFactory: () => ({}) as never,
      serverFactory: async () => server,
      request,
      now: monotonicClock(),
    });

    expect(result.passed).toBe(false);
    expect(result.error).toBe("provider unavailable");
    expect(server.close).toHaveBeenCalledOnce();
  });

  it("завершує runtime навіть коли live eval має semantic FAIL", async () => {
    const runtime = createFakeRuntime();
    const close = vi.spyOn(runtime, "close");
    const request = createRequestWithWorkflow(runtime, {
      status: 200,
      body: {
        status: "completed",
        threadId: "thread",
        state: {
          topic: "L10_CTX_PROOF",
          draft: "Без discount.",
          hasDiscount: false,
          attempts: 1,
          maxAttempts: 2,
          outcome: "rejected",
        },
      },
    });

    const result = await runLiveScenario({
      environment,
      createRuntime: async () => runtime,
      appFactory: () => ({}) as never,
      serverFactory: async () => createFakeServer(),
      request,
      now: monotonicClock(),
    });

    expect(result.passed).toBe(false);
    expect(close).toHaveBeenCalledOnce();
  });

  it("редагує provider error і не виводить ключ", () => {
    const message = formatLiveErrorMessage(
      new Error("401 OPENROUTER_API_KEY=secret sk-1234567890abcdef authorization=Bearer abc"),
    );

    expect(message).not.toContain("secret");
    expect(message).not.toContain("sk-1234567890abcdef");
    expect(message).not.toContain("Bearer abc");
    expect(message).toContain("[REDACTED]");
  });

  it("відхиляє негативні metrics і розбіжність attempts/requested model", async () => {
    const runtime = createFakeRuntime();
    const request = vi.fn<LiveHttpRequest>(async (_url, init) => {
      if (init?.method === "POST" && String(init.body).includes('"topic":""')) {
        return { status: 400, json: async () => ({ error: { code: "INVALID_INPUT" } }) };
      }
      if (String(init?.body).includes('"maxAttempts":2')) {
        await runtime.openai.responses.create({ model: "wrong-model" });
        return {
          status: 200,
          json: async () => ({
            status: "completed",
            threadId: "thread-corrupt",
            state: {
              topic: "L10_CTX_PROOF",
              draft: "L10_CTX_PROOF: знижка.",
              hasDiscount: true,
              attempts: 2,
              maxAttempts: 2,
              outcome: "approved",
            },
          }),
        };
      }
      return { status: 200, json: async () => ({ status: "ok" }) };
    });
    runtime.openai.responses.create = vi.fn(async () => ({
      status: "completed",
      model: "deepseek/deepseek-v4-flash-20260215",
      usage: { input_tokens: -1, output_tokens: 2, total_tokens: 1 },
    })) as unknown as typeof runtime.openai.responses.create;

    const result = await runLiveApplicationEval({
      environment,
      runtime,
      appFactory: () => ({}) as never,
      serverFactory: async () => createFakeServer(),
      request,
      now: monotonicClock(),
    });

    expect(result.passed).toBe(false);
    expect(
      result.checks.find((check) => check.id === "workflow-attempts-match-model-calls")?.passed,
    ).toBe(false);
    expect(
      result.checks.find((check) => check.id === "requested-model-matches-runtime")?.passed,
    ).toBe(false);
    expect(
      result.checks.find((check) => check.id === "provider-metrics-positive-when-present")?.passed,
    ).toBe(false);
  });
});

function createFakeRuntime(): LiveRuntime {
  const openai = {
    responses: {
      create: vi.fn(async () => ({
        status: "completed",
        model: "deepseek/deepseek-v4-flash-20260215",
        output_text: "L10_CTX_PROOF: текст зі знижкою.",
        usage: {
          input_tokens: 32,
          output_tokens: 14,
          total_tokens: 46,
          cost: 0.0002,
        },
      })),
    },
  };

  return {
    openai: openai as unknown as LiveRuntime["openai"],
    dependencies: {} as LiveRuntime["dependencies"],
    close: vi.fn(async () => undefined),
  };
}

function createFakeServer(): OwnedLiveServer & { close: ReturnType<typeof vi.fn> } {
  return {
    baseUrl: "http://127.0.0.1:43123",
    close: vi.fn(async () => undefined),
  };
}

function createPassRequest(runtime: LiveRuntime): LiveHttpRequest & ReturnType<typeof vi.fn> {
  return createRequestSequence(runtime, [
    { status: 200, body: { status: "ok" } },
    { status: 400, body: { error: { code: "INVALID_INPUT" } } },
    {
      status: 200,
      body: {
        status: "completed",
        threadId: "thread-pass",
        state: {
          topic: "L10_CTX_PROOF",
          draft: "L10_CTX_PROOF: Нова колекція зі знижкою 15%.",
          hasDiscount: true,
          attempts: 1,
          maxAttempts: 2,
          outcome: "approved",
        },
      },
      callProvider: true,
    },
  ]);
}

function createRequestWithWorkflow(
  runtime: LiveRuntime,
  workflow: { status: number; body: unknown },
): LiveHttpRequest & ReturnType<typeof vi.fn> {
  return createRequestSequence(runtime, [
    { status: 200, body: { status: "ok" } },
    { status: 400, body: { error: { code: "INVALID_INPUT" } } },
    { ...workflow, callProvider: true },
  ]);
}

function createRequestSequence(
  runtime: LiveRuntime,
  responses: Array<{ status: number; body: unknown; callProvider?: boolean }>,
): LiveHttpRequest & ReturnType<typeof vi.fn> {
  return vi.fn<LiveHttpRequest>(async () => {
    const next = responses.shift();
    if (next === undefined) {
      throw new Error("unexpected HTTP request");
    }
    if (next.callProvider) {
      await runtime.openai.responses.create({ model: "~deepseek/deepseek-v4-flash-latest" });
    }
    return {
      status: next.status,
      json: async () => next.body,
    };
  });
}

function monotonicClock(): () => number {
  let current = 0;
  return () => (current += 10);
}
