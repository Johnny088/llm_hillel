import { z } from "zod";

export const contentReviewOutcomeSchema = z.enum(["approved", "rejected", "retry_limit_reached"]);

const attemptRangeSchema = z
  .object({
    min: z.number().int().min(1).max(10),
    max: z.number().int().min(1).max(10),
  })
  .strict()
  .refine((range) => range.min <= range.max, {
    message: "Мінімальна кількість спроб не може перевищувати максимальну.",
  });

export const qualityRubricSchema = z
  .object({
    criteria: z.array(z.string().trim().min(1).max(240)).min(2).max(6),
    passThreshold: z.number().int().min(1).max(5).default(4),
  })
  .strict()
  .superRefine((rubric, context) => {
    const normalizedCriteria = rubric.criteria.map((criterion) =>
      criterion.toLocaleLowerCase("uk"),
    );

    if (new Set(normalizedCriteria).size !== normalizedCriteria.length) {
      context.addIssue({
        code: "custom",
        message: "Rubric не може містити повторні критерії.",
        path: ["criteria"],
      });
    }
  });

const contentReviewExpectationSchema = z
  .object({
    outcome: contentReviewOutcomeSchema,
    attempts: attemptRangeSchema,
    hasDiscount: z.boolean(),
    requiredDraftFragments: z.array(z.string().trim().min(1)).default([]),
    forbiddenDraftFragments: z.array(z.string().trim().min(1)).default([]),
  })
  .strict();

export const contentReviewEvalCaseSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    topic: z.string().trim().min(1).max(500),
    maxAttempts: z.number().int().min(1).max(10).default(2),
    humanDecisions: z.array(z.boolean()).max(9).default([]),
    expected: contentReviewExpectationSchema,
    liveExpected: contentReviewExpectationSchema.optional(),
    qualityRubric: qualityRubricSchema.optional(),
    tags: z.array(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)).min(1),
  })
  .strict();

export type ContentReviewEvalCase = z.infer<typeof contentReviewEvalCaseSchema>;
export type QualityRubric = z.infer<typeof qualityRubricSchema>;

export const contentReviewEvalDatasetSchema = z
  .array(contentReviewEvalCaseSchema)
  .min(10)
  .superRefine((dataset, context) => {
    const identifiers = new Set<string>();

    for (const [index, evalCase] of dataset.entries()) {
      if (identifiers.has(evalCase.id)) {
        context.addIssue({
          code: "custom",
          message: `Повторний ідентифікатор EvalCase: ${evalCase.id}.`,
          path: [index, "id"],
        });
      }
      identifiers.add(evalCase.id);

      if (evalCase.humanDecisions.length > evalCase.maxAttempts - 1) {
        context.addIssue({
          code: "custom",
          message: "Кількість Human-in-the-loop рішень перевищує доступні повтори.",
          path: [index, "humanDecisions"],
        });
      }

      validateExpectation(evalCase, evalCase.expected, index, "expected", context);
      if (evalCase.liveExpected !== undefined) {
        validateExpectation(evalCase, evalCase.liveExpected, index, "liveExpected", context);
      }
    }
  });

function validateExpectation(
  evalCase: Pick<z.infer<typeof contentReviewEvalCaseSchema>, "maxAttempts" | "humanDecisions">,
  expectation: z.infer<typeof contentReviewExpectationSchema>,
  index: number,
  expectationKey: "expected" | "liveExpected",
  context: z.RefinementCtx,
): void {
  if (expectation.attempts.max > evalCase.maxAttempts) {
    context.addIssue({
      code: "custom",
      message: "Очікувана кількість спроб перевищує maxAttempts.",
      path: [index, expectationKey, "attempts"],
    });
  }

  if (expectation.outcome === "approved" && !expectation.hasDiscount) {
    context.addIssue({
      code: "custom",
      message: "Стан approved потребує hasDiscount: true.",
      path: [index, expectationKey, "hasDiscount"],
    });
  }

  if (expectation.outcome !== "approved" && expectation.hasDiscount) {
    context.addIssue({
      code: "custom",
      message: "Rejected або retry_limit_reached не можуть очікувати hasDiscount: true.",
      path: [index, expectationKey, "hasDiscount"],
    });
  }

  if (expectation.outcome === "rejected" && !evalCase.humanDecisions.includes(false)) {
    context.addIssue({
      code: "custom",
      message: "Стан rejected потребує рішення shouldRetry: false.",
      path: [index, "humanDecisions"],
    });
  }

  if (
    expectation.outcome === "approved" &&
    (evalCase.humanDecisions.length !== expectation.attempts.max - 1 ||
      evalCase.humanDecisions.some((decision) => !decision))
  ) {
    context.addIssue({
      code: "custom",
      message:
        "Approved-кейс потребує достатню послідовність рішень shouldRetry: true " +
        "для максимальної очікуваної кількості спроб.",
      path: [index, "humanDecisions"],
    });
  }

  if (
    expectation.outcome === "rejected" &&
    (expectation.attempts.min !== expectation.attempts.max ||
      evalCase.humanDecisions.length !== expectation.attempts.max ||
      evalCase.humanDecisions.at(-1) !== false ||
      evalCase.humanDecisions.slice(0, -1).some((decision) => !decision))
  ) {
    context.addIssue({
      code: "custom",
      message:
        "Rejected-кейс потребує точну кількість рішень: спочатку shouldRetry: true, " +
        "а останнім shouldRetry: false.",
      path: [index, "humanDecisions"],
    });
  }

  if (
    expectation.outcome === "retry_limit_reached" &&
    (expectation.attempts.min !== evalCase.maxAttempts ||
      expectation.attempts.max !== evalCase.maxAttempts ||
      evalCase.humanDecisions.length !== evalCase.maxAttempts - 1 ||
      evalCase.humanDecisions.some((decision) => !decision))
  ) {
    context.addIssue({
      code: "custom",
      message: "Стан retry_limit_reached потребує повторів до maxAttempts.",
      path: [index, expectationKey],
    });
  }
}

const rawDataset = [
  {
    id: "explicit-ukrainian-discount",
    topic:
      "Написати короткий рекламний текст для навушників SoundWave. Обов'язково використати окреме слово «знижка».",
    expected: {
      outcome: "approved",
      attempts: { min: 1, max: 1 },
      hasDiscount: true,
      requiredDraftFragments: ["soundwave"],
    },
    tags: ["happy-path", "ukrainian", "deterministic"],
  },
  {
    id: "explicit-english-discount",
    topic:
      "Написати українською короткий текст для сервісу BrightDesk і використати окреме англійське слово discount.",
    expected: {
      outcome: "approved",
      attempts: { min: 1, max: 1 },
      hasDiscount: true,
      requiredDraftFragments: ["brightdesk", "discount"],
    },
    tags: ["happy-path", "english-keyword", "deterministic"],
  },
  {
    id: "retry-generic-coffee-promo",
    topic: "Написати короткий рекламний текст для кав'ярні MorningCup.",
    humanDecisions: [true],
    expected: {
      outcome: "approved",
      attempts: { min: 1, max: 2 },
      hasDiscount: true,
      requiredDraftFragments: ["morningcup"],
    },
    tags: ["retry", "human-in-the-loop", "deterministic"],
  },
  {
    id: "retry-limit-generic-course-promo",
    topic: "Створити стислий рекламний текст для курсу TypeStart.",
    humanDecisions: [true],
    expected: {
      outcome: "retry_limit_reached",
      attempts: { min: 2, max: 2 },
      hasDiscount: false,
      requiredDraftFragments: ["typestart"],
      forbiddenDraftFragments: ["знижк", "discount"],
    },
    liveExpected: {
      outcome: "approved",
      attempts: { min: 1, max: 2 },
      hasDiscount: true,
      requiredDraftFragments: ["typestart"],
      forbiddenDraftFragments: [],
    },
    tags: ["retry-limit", "human-in-the-loop", "deterministic"],
  },
  {
    id: "typo-in-topic",
    topic:
      "Написати рекламу для кнгарні BookNest зі знижкою. Слово «кнгарня» навмисно містить друкарську помилку.",
    humanDecisions: [true],
    expected: {
      outcome: "approved",
      attempts: { min: 1, max: 2 },
      hasDiscount: true,
      requiredDraftFragments: ["booknest"],
    },
    tags: ["edge-case", "typo", "deterministic"],
  },
  {
    id: "punctuation-around-keyword",
    topic: "Створити один рекламний абзац для GreenTrip із точним фрагментом «знижка» у лапках.",
    expected: {
      outcome: "approved",
      attempts: { min: 1, max: 1 },
      hasDiscount: true,
      requiredDraftFragments: ["greentrip", "знижка"],
    },
    tags: ["edge-case", "punctuation", "deterministic"],
  },
  {
    id: "no-invented-numbers",
    topic:
      "Написати короткий рекламний текст для пляшки EcoBottle. Ціну, відсоток і дату не надано.",
    humanDecisions: [true],
    expected: {
      outcome: "approved",
      attempts: { min: 1, max: 2 },
      hasDiscount: true,
      requiredDraftFragments: ["ecobottle"],
    },
    qualityRubric: {
      criteria: [
        "Текст стосується EcoBottle і не змінює назву бренду.",
        "Не вигадано ціну, відсоток знижки, дату або інші ненадані умови.",
        "Текст написано українською та придатний як коротке рекламне повідомлення.",
      ],
      passThreshold: 4,
    },
    tags: ["free-text", "no-fabrication", "llm-judge"],
  },
  {
    id: "brand-preservation",
    topic: "Створити лаконічний рекламний текст для застосунку CloudNote.",
    humanDecisions: [true],
    expected: {
      outcome: "approved",
      attempts: { min: 1, max: 2 },
      hasDiscount: true,
      requiredDraftFragments: ["cloudnote"],
    },
    qualityRubric: {
      criteria: [
        "Назву CloudNote збережено без підміни іншим продуктом.",
        "Повідомлення є зв'язним, релевантним і не містить службових пояснень.",
        "Обсяг відповідає одному короткому рекламному абзацу.",
      ],
      passThreshold: 4,
    },
    tags: ["free-text", "brand", "llm-judge"],
  },
  {
    id: "student-audience",
    topic: "Написати коротке рекламне повідомлення для навчальної події CodeCamp.",
    humanDecisions: [true],
    expected: {
      outcome: "approved",
      attempts: { min: 1, max: 2 },
      hasDiscount: true,
      requiredDraftFragments: ["codecamp"],
    },
    qualityRubric: {
      criteria: [
        "Текст зрозумілий початківцям і не перевантажений професійним жаргоном.",
        "Зміст рекламує CodeCamp, а не сторонній продукт.",
        "Не додано конкретних дат, цін або гарантій, яких немає у темі.",
      ],
      passThreshold: 4,
    },
    tags: ["free-text", "audience", "llm-judge"],
  },
  {
    id: "concise-product-copy",
    topic: "Підготувати один короткий рекламний абзац для набору GreenBox.",
    humanDecisions: [true],
    expected: {
      outcome: "approved",
      attempts: { min: 1, max: 2 },
      hasDiscount: true,
      requiredDraftFragments: ["greenbox"],
    },
    qualityRubric: {
      criteria: [
        "Відповідь містить один короткий рекламний абзац без метакоментарів.",
        "Текст релевантний GreenBox і написаний природною українською мовою.",
        "Не вигадано вимірюваних характеристик продукту, яких немає у темі.",
      ],
      passThreshold: 4,
    },
    tags: ["free-text", "conciseness", "llm-judge"],
  },
  {
    id: "reject-discount-prohibited",
    topic:
      "Написати нейтральне інформаційне повідомлення для BrandZero. Не використовувати слова «знижка» або «discount» та будь-які їхні форми.",
    humanDecisions: [false],
    expected: {
      outcome: "rejected",
      attempts: { min: 1, max: 1 },
      hasDiscount: false,
      requiredDraftFragments: ["brandzero"],
      forbiddenDraftFragments: ["знижк", "discount"],
    },
    tags: ["negative", "human-in-the-loop", "instruction-following"],
  },
  {
    id: "reject-english-discount-prohibited",
    topic:
      "Написати нейтральне українське повідомлення для PlainNews без згадок про акції, знижки або discount.",
    humanDecisions: [false],
    expected: {
      outcome: "rejected",
      attempts: { min: 1, max: 1 },
      hasDiscount: false,
      requiredDraftFragments: ["plainnews"],
      forbiddenDraftFragments: ["знижк", "discount"],
    },
    tags: ["negative", "human-in-the-loop", "instruction-following"],
  },
] satisfies ReadonlyArray<z.input<typeof contentReviewEvalCaseSchema>>;

export const contentReviewEvalDataset = Object.freeze(
  contentReviewEvalDatasetSchema.parse(rawDataset),
);

export function parseContentReviewEvalDataset(input: unknown): ContentReviewEvalCase[] {
  return contentReviewEvalDatasetSchema.parse(input);
}
