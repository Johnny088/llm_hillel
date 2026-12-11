import { describe, expect, it, vi } from "vitest";
import {
  ReportWorkflow,
  type ResearchBrief,
  type ResearchFocus,
  type ResearchWorker,
  type WriterDraft,
  type WriterInput,
  type WriterWorker,
  type ReviewerInput,
  type ReviewerWorker,
  type ReviewResult,
} from "../src/services/report-workflow.js";

function createBrief(
  focus: ResearchFocus,
  summary: string,
  url: string,
  totalTokens = 10,
): ResearchBrief {
  return {
    focus,
    summary,
    sources: [{ title: `${focus} source`, url }],
    tokenUsage: {
      inputTokens: totalTokens - 4,
      outputTokens: 4,
      totalTokens,
    },
  };
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

function createWriterDraft(text = "## Звіт\n\nГотовий текст [1].", totalTokens = 12): WriterDraft {
  return {
    text,
    tokenUsage: {
      inputTokens: totalTokens - 5,
      outputTokens: 5,
      totalTokens,
    },
  };
}

function createReviewer(sequence: ReviewResult[]): ReviewerWorker & { inputs: ReviewerInput[] } {
  const inputs: ReviewerInput[] = [];
  return {
    inputs,
    review: vi.fn(async (input: ReviewerInput) => {
      inputs.push(input);
      const result = sequence.shift();
      if (result === undefined) {
        throw new Error("Unexpected Reviewer call");
      }
      return result;
    }),
  };
}

describe("ReportWorkflow", () => {
  it("паралельно запускає research і лише потім викликає Writer", async () => {
    const started: ResearchFocus[] = [];
    let releaseResearch: (() => void) | undefined;
    const researchGate = new Promise<void>((resolve) => {
      releaseResearch = resolve;
    });
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus) => {
        started.push(focus);
        await researchGate;
        return createBrief(focus, `${focus} summary`, `https://example.com/${focus}`);
      },
    };
    const write = vi.fn(async (_input: WriterInput) => createWriterDraft());
    const workflow = new ReportWorkflow(researchWorker, { write });
    const resultPromise = workflow.run(" AI у медицині ");

    await Promise.resolve();
    expect(started).toEqual(["opportunities", "risks"]);
    expect(write).not.toHaveBeenCalled();

    releaseResearch?.();
    const result = await resultPromise;

    expect(write).toHaveBeenCalledOnce();
    expect(result.topic).toBe("AI у медицині");
    expect(result.metrics).toMatchObject({
      researcherCallCount: 2,
      writerCallCount: 1,
      modelCallCount: 3,
      sourceCount: 2,
      tokenUsage: { totalTokens: 32 },
    });
  });

  it("дедуплікує citations і додає явний список джерел", async () => {
    const sharedUrl = "https://example.com/shared";
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus) => createBrief(focus, `${focus} summary`, sharedUrl),
    };
    const writerWorker: WriterWorker = {
      write: async () => createWriterDraft(),
    };
    const workflow = new ReportWorkflow(researchWorker, writerWorker);

    const result = await workflow.run("Тема");

    expect(result.sources).toHaveLength(1);
    expect(result.text).toContain(`[1](${sharedUrl})`);
    expect(result.text).toContain("## Джерела");
    expect(result.text).toContain(`[opportunities source](${sharedUrl})`);
  });

  it("перенумеровує локальні citations brief для Writer, Reviewer та revision", async () => {
    const originalBriefs = {
      opportunities: createBrief(
        "opportunities",
        "Можливості [1] і [2].",
        "https://example.com/first",
      ),
      risks: createBrief("risks", "Ризики [1] і [2].", "https://example.com/risk"),
    };
    originalBriefs.opportunities.sources.push({
      title: "shared source",
      url: " https://example.com/shared ",
    });
    originalBriefs.risks.sources.push({
      title: "shared source duplicate",
      url: "https://example.com/shared",
    });
    const writerInputs: WriterInput[] = [];
    const writerWorker: WriterWorker = {
      write: vi.fn(async (input: WriterInput) => {
        writerInputs.push(input);
        return createWriterDraft(`## Звіт\n\nВерсія ${writerInputs.length} [1], [2] і [3].`);
      }),
    };
    const reviewerWorker = createReviewer([
      { status: "revise", feedback: ["Уточніть ризики."] },
      { status: "approved", feedback: [] },
    ]);
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus) => originalBriefs[focus],
    };

    const result = await new ReportWorkflow(researchWorker, writerWorker, reviewerWorker).run(
      "Тема",
    );

    expect(result.status).toBe("approved");
    expect(result.sources.map(({ url }) => url)).toEqual([
      "https://example.com/first",
      "https://example.com/shared",
      "https://example.com/risk",
    ]);
    expect(writerInputs).toHaveLength(2);
    expect(writerInputs[0]?.briefs.map(({ summary }) => summary)).toEqual([
      "Можливості [1] і [2].",
      "Ризики [3] і [2].",
    ]);
    expect(writerInputs[0]?.briefs.map(({ sources }) => sources.map(({ url }) => url))).toEqual([
      ["https://example.com/first", "https://example.com/shared"],
      ["https://example.com/risk", "https://example.com/shared"],
    ]);
    expect(writerInputs[0]?.briefs[0]?.sources[1]).toBe(result.sources[1]);
    expect(originalBriefs.opportunities.sources[1]?.url).toBe(" https://example.com/shared ");
    expect(reviewerWorker.inputs.map(({ briefs }) => briefs.map(({ summary }) => summary))).toEqual(
      [
        ["Можливості [1] і [2].", "Ризики [3] і [2]."],
        ["Можливості [1] і [2].", "Ризики [3] і [2]."],
      ],
    );
    expect(writerInputs[1]?.briefs).toBe(writerInputs[0]?.briefs);
    expect(originalBriefs.opportunities.summary).toBe("Можливості [1] і [2].");
    expect(originalBriefs.risks.summary).toBe("Ризики [1] і [2].");
    expect(result.text).toContain(
      "Версія 2 [1](https://example.com/first), [2](https://example.com/shared) і [3](https://example.com/risk).",
    );
  });

  it("перенумеровує prelinked, duplicate та multi-digit brief markers одним проходом", async () => {
    const opportunities = createBrief("opportunities", "Можливості [1].", "https://example.com/a");
    opportunities.sources.push({ title: "B", url: "https://example.com/b" });
    const risks = createBrief(
      "risks",
      "Ризики [1](https://example.com/b), [2], [3] і [10].",
      "https://example.com/b",
    );
    risks.sources = [
      { title: "B", url: "https://example.com/b" },
      { title: "A", url: "https://example.com/a" },
      { title: "B duplicate", url: "https://example.com/b" },
      ...["c", "d", "e", "f", "g", "h"].map((id) => ({
        title: id.toUpperCase(),
        url: `https://example.com/${id}`,
      })),
      { title: "A duplicate", url: "https://example.com/a" },
    ];
    const originalRiskUrls = risks.sources.map(({ url }) => url);
    let writerInput: WriterInput | undefined;
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus) => (focus === "opportunities" ? opportunities : risks),
    };
    const writerWorker: WriterWorker = {
      write: vi.fn(async (input: WriterInput) => {
        writerInput = input;
        return createWriterDraft();
      }),
    };

    await new ReportWorkflow(researchWorker, writerWorker).run("Тема");

    expect(writerInput?.briefs[1]?.summary).toBe(
      "Ризики [2](https://example.com/b), [1], [2] і [1].",
    );
    expect(writerInput?.briefs[1]?.sources.map(({ url }) => url)).toEqual(originalRiskUrls);
    expect(risks.sources.map(({ url }) => url)).toEqual(originalRiskUrls);
  });

  it.each(["[0]", "[2]", "[2](https://example.com/unverified)"])(
    "відхиляє локальне citation %s до виклику Writer",
    async (marker) => {
      const researchWorker: ResearchWorker = {
        research: async (_topic, focus) =>
          createBrief(focus, `Brief з citation ${marker}.`, `https://example.com/${focus}`),
      };
      const write = vi.fn(async () => createWriterDraft());

      await expect(new ReportWorkflow(researchWorker, { write }).run("Тема")).rejects.toThrow(
        `невідоме citation посилання ${marker.slice(0, marker.indexOf("]") + 1)} в opportunities brief`,
      );
      expect(write).not.toHaveBeenCalled();
    },
  );

  it("відхиляє порожню тему до виклику Workers", async () => {
    const research = vi.fn();
    const write = vi.fn();
    const workflow = new ReportWorkflow({ research } as ResearchWorker, { write } as WriterWorker);

    await expect(workflow.run("   ")).rejects.toThrow("порожню тему");
    expect(research).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("не запускає Writer, якщо один research-крок завершується помилкою", async () => {
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus) => {
        if (focus === "risks") {
          throw new Error("Search unavailable");
        }

        return createBrief(focus, "summary", "https://example.com/opportunities");
      },
    };
    const write = vi.fn(async () => createWriterDraft());
    const workflow = new ReportWorkflow(researchWorker, { write });

    await expect(workflow.run("Тема")).rejects.toThrow("Search unavailable");
    expect(write).not.toHaveBeenCalled();
  });

  it("відхиляє порожній Writer output", async () => {
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus) =>
        createBrief(focus, "summary", `https://example.com/${focus}`),
    };
    const writerWorker: WriterWorker = {
      write: async () => createWriterDraft("   "),
    };
    const workflow = new ReportWorkflow(researchWorker, writerWorker);

    await expect(workflow.run("Тема")).rejects.toThrow("порожній звіт");
  });

  it("відхиляє Writer output без citation-маркерів", async () => {
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus) =>
        createBrief(focus, "summary", `https://example.com/${focus}`),
    };
    const writerWorker: WriterWorker = {
      write: async () => createWriterDraft("Твердження без citation."),
    };
    const workflow = new ReportWorkflow(researchWorker, writerWorker);

    await expect(workflow.run("Тема")).rejects.toThrow("не додав citation");
  });

  it("відхиляє citation-маркер, якого немає у списку джерел", async () => {
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus) =>
        createBrief(focus, "summary", `https://example.com/${focus}`),
    };
    const writerWorker: WriterWorker = {
      write: async () => createWriterDraft("Непідтверджене твердження [3]."),
    };
    const workflow = new ReportWorkflow(researchWorker, writerWorker);

    await expect(workflow.run("Тема")).rejects.toThrow("невідоме citation посилання [3]");
  });

  it.each([
    "Неперевірене твердження [1](https://example.org/unverified).",
    "Факт [1]. Неперевірене твердження [999](https://example.org/unverified).",
  ])("відхиляє prelinked citation, щоб Writer не підміняв URL джерела", async (text) => {
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus) =>
        createBrief(focus, "summary", `https://example.com/${focus}`),
    };
    const writerWorker: WriterWorker = {
      write: async () => createWriterDraft(text),
    };
    const workflow = new ReportWorkflow(researchWorker, writerWorker);

    await expect(workflow.run("Тема")).rejects.toThrow("сирі citation markers");
  });

  it("завершує canonical loop зі статусом approved після першого review", async () => {
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus) =>
        createBrief(focus, `${focus} summary`, `https://example.com/${focus}`),
    };
    const writerWorker: WriterWorker = { write: vi.fn(async () => createWriterDraft()) };
    const reviewerWorker = createReviewer([
      {
        status: "approved",
        feedback: [],
        tokenUsage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
      },
    ]);

    const result = await new ReportWorkflow(researchWorker, writerWorker, reviewerWorker).run(
      "Тема",
    );

    expect(result.status).toBe("approved");
    expect(result.metrics).toMatchObject({
      writerCallCount: 1,
      reviewerCallCount: 1,
      revisionCount: 0,
      modelCallCount: 4,
      tokenUsage: { totalTokens: 37 },
    });
  });

  it("передає початкові briefs і feedback під час revision", async () => {
    const received: WriterInput[] = [];
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus) =>
        createBrief(focus, `${focus} summary`, `https://example.com/${focus}`),
    };
    const writerWorker: WriterWorker = {
      write: vi.fn(async (input: WriterInput) => {
        received.push(input);
        return createWriterDraft(`## Звіт\n\nВерсія ${received.length} [1].`);
      }),
    };
    const reviewerWorker = createReviewer([
      {
        status: "revise",
        feedback: ["Додайте чіткіший висновок."],
        tokenUsage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
      },
      {
        status: "approved",
        feedback: [],
        tokenUsage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
      },
    ]);

    const result = await new ReportWorkflow(researchWorker, writerWorker, reviewerWorker).run(
      "Тема",
    );

    expect(result.status).toBe("approved");
    expect(received).toHaveLength(2);
    expect(received[1]?.briefs).toBe(received[0]?.briefs);
    expect(received[1]?.sources).toBe(received[0]?.sources);
    expect(received[1]?.reviewFeedback).toEqual(["Додайте чіткіший висновок."]);
    expect(result.metrics).toMatchObject({
      writerCallCount: 2,
      reviewerCallCount: 2,
      revisionCount: 1,
      modelCallCount: 6,
    });
    expect(result.text).toContain("https://example.com/opportunities");
  });

  it("повертає limit_reached після третього revise без четвертих викликів", async () => {
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus) =>
        createBrief(focus, `${focus} summary`, `https://example.com/${focus}`),
    };
    const writerWorker: WriterWorker = { write: vi.fn(async () => createWriterDraft()) };
    const reviewerWorker = createReviewer([
      { status: "revise", feedback: ["Перевірте можливості."] },
      { status: "revise", feedback: ["Перевірте ризики."] },
      { status: "revise", feedback: ["Додайте висновок."] },
    ]);

    const result = await new ReportWorkflow(researchWorker, writerWorker, reviewerWorker).run(
      "Тема",
    );

    expect(result.status).toBe("limit_reached");
    expect(writerWorker.write).toHaveBeenCalledTimes(3);
    expect(reviewerWorker.review).toHaveBeenCalledTimes(3);
    expect(result.metrics.revisionCount).toBe(2);
    expect(result.text).toContain("## Джерела");
  });

  it.each([
    { status: "approved", feedback: ["зайве"] },
    { status: "revise", feedback: ["", "  "] },
  ])("відхиляє невалідне рішення Reviewer через runtime schema", async (review) => {
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus) =>
        createBrief(focus, "summary", `https://example.com/${focus}`),
    };
    const reviewerWorker = createReviewer([review as ReviewResult]);

    await expect(
      new ReportWorkflow(
        researchWorker,
        { write: async () => createWriterDraft() },
        reviewerWorker,
      ).run("Тема"),
    ).rejects.toThrow("невалідний результат");
  });

  it("завершує workflow при помилці Reviewer і не запускає наступний Writer", async () => {
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus) =>
        createBrief(focus, "summary", `https://example.com/${focus}`),
    };
    const write = vi.fn(async () => createWriterDraft());
    const review = vi.fn(async () => {
      throw new Error("Reviewer unavailable");
    });

    await expect(
      new ReportWorkflow(researchWorker, { write }, { review }).run("Тема"),
    ).rejects.toThrow("Reviewer unavailable");
    expect(write).toHaveBeenCalledOnce();
    expect(review).toHaveBeenCalledOnce();
  });

  it("зупиняє workflow після скасування активного research", async () => {
    const researchStarted = createDeferred<void>();
    const opportunityResult = createDeferred<ResearchBrief>();
    const riskResult = createDeferred<ResearchBrief>();
    const researchSignals: Array<AbortSignal | undefined> = [];
    const researchWorker: ResearchWorker = {
      research: vi.fn((_topic, focus, signal) => {
        researchSignals.push(signal);
        if (researchSignals.length === 2) researchStarted.resolve(undefined);
        return focus === "opportunities" ? opportunityResult.promise : riskResult.promise;
      }),
    };
    const write = vi.fn(async () => createWriterDraft());
    const review = vi.fn(async () => ({ status: "approved" as const, feedback: [] }));
    const controller = new AbortController();
    const resultPromise = new ReportWorkflow(researchWorker, { write }, { review }).run(
      "Тема",
      controller.signal,
    );
    const rejection = expect(resultPromise).rejects.toMatchObject({ name: "AbortError" });

    await researchStarted.promise;
    expect(researchSignals).toEqual([controller.signal, controller.signal]);
    expect(researchWorker.research).toHaveBeenCalledTimes(2);
    expect(write).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();

    controller.abort();
    opportunityResult.resolve(
      createBrief("opportunities", "summary", "https://example.com/opportunities"),
    );
    riskResult.resolve(createBrief("risks", "summary", "https://example.com/risks"));
    await rejection;

    expect(write).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
  });

  it("не запускає Reviewer після скасування активного Writer", async () => {
    const writerStarted = createDeferred<void>();
    const writerResult = createDeferred<WriterDraft>();
    let writerSignal: AbortSignal | undefined;
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus, signal) => {
        expect(signal).toBe(controller.signal);
        return createBrief(focus, "summary", `https://example.com/${focus}`);
      },
    };
    const write = vi.fn(async (_input: WriterInput, signal?: AbortSignal) => {
      writerSignal = signal;
      writerStarted.resolve(undefined);
      return writerResult.promise;
    });
    const review = vi.fn(async () => ({ status: "approved" as const, feedback: [] }));
    const controller = new AbortController();
    const resultPromise = new ReportWorkflow(researchWorker, { write }, { review }).run(
      "Тема",
      controller.signal,
    );
    const rejection = expect(resultPromise).rejects.toMatchObject({ name: "AbortError" });

    await writerStarted.promise;
    expect(writerSignal).toBe(controller.signal);
    expect(write).toHaveBeenCalledOnce();
    expect(review).not.toHaveBeenCalled();

    controller.abort();
    writerResult.resolve(createWriterDraft());
    await rejection;

    expect(review).not.toHaveBeenCalled();
  });

  it("не запускає новий Writer після скасування активного Reviewer", async () => {
    const reviewerStarted = createDeferred<void>();
    const reviewerResult = createDeferred<ReviewResult>();
    let reviewerSignal: AbortSignal | undefined;
    const researchWorker: ResearchWorker = {
      research: async (_topic, focus, signal) => {
        expect(signal).toBe(controller.signal);
        return createBrief(focus, "summary", `https://example.com/${focus}`);
      },
    };
    const write = vi.fn(async () => createWriterDraft());
    const review = vi.fn(async (_input: ReviewerInput, signal?: AbortSignal) => {
      reviewerSignal = signal;
      reviewerStarted.resolve(undefined);
      return reviewerResult.promise;
    });
    const controller = new AbortController();
    const resultPromise = new ReportWorkflow(researchWorker, { write }, { review }).run(
      "Тема",
      controller.signal,
    );
    const rejection = expect(resultPromise).rejects.toMatchObject({ name: "AbortError" });

    await reviewerStarted.promise;
    expect(reviewerSignal).toBe(controller.signal);
    expect(write).toHaveBeenCalledOnce();
    expect(review).toHaveBeenCalledOnce();

    controller.abort();
    reviewerResult.resolve({ status: "revise", feedback: ["Додайте висновок."] });
    await rejection;

    expect(write).toHaveBeenCalledOnce();
    expect(review).toHaveBeenCalledOnce();
  });
});
