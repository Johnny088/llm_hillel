import { ScriptedDraftGenerator } from "./testing/scripted-draft-generator.js";
import type { ContentReviewGeneratorFactory } from "./agent-adapter.js";
import {
  qualityJudgeResultSchema,
  type QualityJudge,
  type QualityJudgeInput,
  type QualityJudgeResult,
} from "./judge.js";
import type { ModelCallObservation } from "./model-observation.js";

const RECORDED_DRAFTS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "explicit-ukrainian-discount": ["SoundWave — навушники, на які вже діє знижка."],
  "explicit-english-discount": ["BrightDesk допомагає працювати зосереджено — доступний discount."],
  "retry-generic-coffee-promo": [
    "MorningCup — ароматна кава для вдалого ранку.",
    "MorningCup — ароматна кава для вдалого ранку, а зараз доступна знижка.",
  ],
  "retry-limit-generic-course-promo": [
    "TypeStart відкриває шлях до системного навчання.",
    "TypeStart пропонує стислий курс для впевненого початку.",
  ],
  "typo-in-topic": ["BookNest — книгарня, де на добірку тижня діє знижка."],
  "punctuation-around-keyword": ["GreenTrip пропонує нові маршрути — «знижка» вже доступна."],
  "no-invented-numbers": ["EcoBottle — практичний вибір, на який доступна знижка."],
  "brand-preservation": ["CloudNote впорядковує нотатки, а нова знижка спрощує старт."],
  "student-audience": ["CodeCamp допомагає почати практикуватися, а знижка полегшує участь."],
  "concise-product-copy": ["GreenBox — зручний набір на щодень, на який діє знижка."],
  "reject-discount-prohibited": ["BrandZero публікує нейтральне інформаційне повідомлення."],
  "reject-english-discount-prohibited": ["PlainNews повідомляє про оновлення сервісу."],
});

export const createOfflineGenerator: ContentReviewGeneratorFactory = ({ evalCase }) => {
  const drafts = RECORDED_DRAFTS[evalCase.id];

  if (drafts === undefined) {
    throw new Error(`Відсутня offline fixture для EvalCase "${evalCase.id}".`);
  }

  return new ScriptedDraftGenerator(drafts);
};

export class RecordedQualityJudge implements QualityJudge {
  public async grade(
    input: QualityJudgeInput,
    _onObservation: (observation: ModelCallObservation) => void,
  ): Promise<QualityJudgeResult> {
    return qualityJudgeResultSchema.parse({
      score: 5,
      passed: true,
      summary: `Recorded rubric fixture для ${input.caseId}.`,
      failedCriteria: [],
    });
  }
}
