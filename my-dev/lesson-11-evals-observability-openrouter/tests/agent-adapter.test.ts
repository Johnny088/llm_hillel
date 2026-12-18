import { GraphRecursionError } from "@langchain/langgraph";
import { describe, expect, it, vi } from "vitest";
import { ScriptedDraftGenerator } from "../src/testing/scripted-draft-generator.js";
import { contentReviewEvalDataset } from "../evals/observability-cases.js";
import { ContentReviewEvalAdapter } from "../src/agent-adapter.js";

function findCase(id: string) {
  const evalCase = contentReviewEvalDataset.find((candidate) => candidate.id === id);

  if (evalCase === undefined) {
    throw new Error(`EvalCase fixture "${id}" не знайдено.`);
  }

  return evalCase;
}

describe("ContentReviewEvalAdapter", () => {
  it("запускає реальний ContentReviewService і проходить retry через resume", async () => {
    const onGeneratorCall = vi.fn();
    const adapter = new ContentReviewEvalAdapter(
      () =>
        new ScriptedDraftGenerator([
          "MorningCup — ароматна кава для ранку.",
          "MorningCup — ароматна кава, на яку діє знижка.",
        ]),
    );

    const result = await adapter.run(
      findCase("retry-generic-coffee-promo"),
      { id: "test", model: "scripted" },
      () => undefined,
      onGeneratorCall,
    );

    expect(result.state).toMatchObject({
      outcome: "approved",
      attempts: 2,
      hasDiscount: true,
    });
    expect(result.generatorCallCount).toBe(2);
    expect(result.consumedHumanDecisions).toBe(1);
    expect(onGeneratorCall).toHaveBeenNthCalledWith(1, 1);
    expect(onGeneratorCall).toHaveBeenNthCalledWith(2, 2);
  });

  it("не виконує повторну генерацію після рішення shouldRetry=false", async () => {
    const adapter = new ContentReviewEvalAdapter(
      () => new ScriptedDraftGenerator(["BrandZero публікує нейтральне повідомлення."]),
    );

    const result = await adapter.run(
      findCase("reject-discount-prohibited"),
      { id: "test", model: "scripted" },
      () => undefined,
    );

    expect(result.state.outcome).toBe("rejected");
    expect(result.generatorCallCount).toBe(1);
    expect(result.consumedHumanDecisions).toBe(1);
  });

  it("передає скасування через AbortSignal до DraftGenerator", async () => {
    const controller = new AbortController();
    let markGeneratorStarted: (() => void) | undefined;
    const generatorStarted = new Promise<void>((resolve) => {
      markGeneratorStarted = resolve;
    });
    let receivedSignal: AbortSignal | undefined;
    const generate = vi.fn((_input: unknown, signal?: AbortSignal) => {
      receivedSignal = signal;
      markGeneratorStarted?.();

      return new Promise<string>((_resolve, reject) => {
        if (signal?.aborted) {
          reject(signal.reason);
          return;
        }

        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    });
    const adapter = new ContentReviewEvalAdapter(() => ({ generate }));

    const run = adapter.run(
      findCase("explicit-ukrainian-discount"),
      { id: "test", model: "scripted" },
      () => undefined,
      () => undefined,
      controller.signal,
    );
    await generatorStarted;
    controller.abort();

    await expect(run).rejects.toBeDefined();
    expect(generate).toHaveBeenCalledOnce();
    expect(receivedSignal).toBeDefined();
    expect(receivedSignal?.aborted).toBe(true);
  });

  it("передає GraphRecursionError як технічну помилку виконання", async () => {
    const adapter = new ContentReviewEvalAdapter(
      () => new ScriptedDraftGenerator(["SoundWave — доступна знижка."]),
      1,
    );

    await expect(
      adapter.run(
        findCase("explicit-ukrainian-discount"),
        { id: "test", model: "scripted" },
        () => undefined,
      ),
    ).rejects.toBeInstanceOf(GraphRecursionError);
  });
});
