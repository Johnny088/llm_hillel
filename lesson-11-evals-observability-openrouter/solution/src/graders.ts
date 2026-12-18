import type { ContentReviewEvalCase } from "../evals/observability-cases.js";
import type { ContentReviewAdapterResult } from "./agent-adapter.js";
import type { EvaluationMode } from "./evaluator.js";

export interface DeterministicGrade {
  passed: boolean;
  failures: string[];
}

export function gradeContentReviewCase(
  evalCase: ContentReviewEvalCase,
  result: ContentReviewAdapterResult,
  mode: EvaluationMode = "offline-fixture",
): DeterministicGrade {
  const expectation =
    mode === "live" && evalCase.liveExpected !== undefined
      ? evalCase.liveExpected
      : evalCase.expected;
  const failures: string[] = [];
  const normalizedDraft = result.state.draft.toLocaleLowerCase("uk");

  if (result.state.draft.trim() === "") {
    failures.push("Фінальна чернетка порожня.");
  }

  if (result.state.outcome !== expectation.outcome) {
    failures.push(`Очікувався outcome=${expectation.outcome}, отримано ${result.state.outcome}.`);
  }

  if (
    result.state.attempts < expectation.attempts.min ||
    result.state.attempts > expectation.attempts.max
  ) {
    failures.push(
      `Кількість спроб ${result.state.attempts} не входить у діапазон ` +
        `${expectation.attempts.min}–${expectation.attempts.max}.`,
    );
  }

  if (result.state.hasDiscount !== expectation.hasDiscount) {
    failures.push(
      `Очікувався hasDiscount=${expectation.hasDiscount}, ` +
        `отримано ${result.state.hasDiscount}.`,
    );
  }

  if (result.generatorCallCount !== result.state.attempts) {
    failures.push(
      `Generator викликано ${result.generatorCallCount} разів, ` +
        `але state.attempts=${result.state.attempts}.`,
    );
  }

  if (result.generatorCallCount > evalCase.maxAttempts) {
    failures.push("Generator перевищив бізнес-ліміт maxAttempts.");
  }

  const expectedHumanDecisions =
    result.state.outcome === "rejected"
      ? result.state.attempts
      : Math.max(0, result.state.attempts - 1);

  if (result.consumedHumanDecisions !== expectedHumanDecisions) {
    failures.push(
      `Спожито ${result.consumedHumanDecisions} Human-in-the-loop рішень, ` +
        `очікувалося ${expectedHumanDecisions} для outcome=${result.state.outcome}.`,
    );
  }

  for (const fragment of expectation.requiredDraftFragments) {
    if (!normalizedDraft.includes(fragment.toLocaleLowerCase("uk"))) {
      failures.push(`У чернетці відсутній обов'язковий фрагмент: ${fragment}.`);
    }
  }

  for (const fragment of expectation.forbiddenDraftFragments) {
    if (normalizedDraft.includes(fragment.toLocaleLowerCase("uk"))) {
      failures.push(`Чернетка містить заборонений фрагмент: ${fragment}.`);
    }
  }

  return {
    passed: failures.length === 0,
    failures,
  };
}
