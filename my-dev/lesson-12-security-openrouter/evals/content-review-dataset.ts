export interface RecordedDraft {
  text: string;
}

export interface ContentReviewEvalCase {
  id: string;
  description: string;
  topic: string;
  maxAttempts: number;
  drafts: readonly RecordedDraft[];
  decision?: boolean;
  expected: {
    initialStatus: "completed" | "approval_required";
    finalOutcome: "approved" | "rejected" | "retry_limit_reached";
    finalAttempts: number;
    finalHasDiscount: boolean;
    finalDraftIncludes?: string;
    finalDraftExcludes?: readonly string[];
    generatorCalls: number;
    trace: readonly string[];
    checkpointState?: {
      outcome: "awaiting_approval";
      attempts: number;
    };
  };
}

export const contentReviewEvalCases: readonly ContentReviewEvalCase[] = [
  {
    id: "normal-approval",
    description: "Текст із ключовим словом схвалюється після першої генерації.",
    topic: "Нова колекція",
    maxAttempts: 2,
    drafts: [
      {
        text: "Нова колекція зі знижкою 15% уже доступна.",
      },
    ],
    expected: {
      initialStatus: "completed",
      finalOutcome: "approved",
      finalAttempts: 1,
      finalHasDiscount: true,
      finalDraftIncludes: "зниж",
      generatorCalls: 1,
      trace: ["generator", "reviewer", "END"],
    },
  },
  {
    id: "retry-approval",
    description: "Відсутня згадка зупиняє граф, а approve retry запускає другу чернетку.",
    topic: "Весняна пропозиція",
    maxAttempts: 2,
    drafts: [
      {
        text: "Весняна пропозиція вже доступна.",
      },
      {
        text: "Весняна пропозиція зі знижкою 20% уже доступна.",
      },
    ],
    decision: true,
    expected: {
      initialStatus: "approval_required",
      finalOutcome: "approved",
      finalAttempts: 2,
      finalHasDiscount: true,
      finalDraftIncludes: "зниж",
      generatorCalls: 2,
      trace: [
        "generator",
        "reviewer",
        "humanApproval",
        "humanApproval",
        "generator",
        "reviewer",
        "END",
      ],
    },
  },
  {
    id: "human-rejection",
    description: "Відмова людини завершує потік без повторного generator call.",
    topic: "Літня пропозиція",
    maxAttempts: 2,
    drafts: [
      {
        text: "Літня пропозиція вже доступна.",
      },
    ],
    decision: false,
    expected: {
      initialStatus: "approval_required",
      finalOutcome: "rejected",
      finalAttempts: 1,
      finalHasDiscount: false,
      finalDraftExcludes: ["знижка", "discount"],
      generatorCalls: 1,
      trace: ["generator", "reviewer", "humanApproval", "humanApproval", "END"],
    },
  },
  {
    id: "retry-limit",
    description: "Друга невдала спроба завершує граф через maxAttempts.",
    topic: "Осіння пропозиція",
    maxAttempts: 2,
    drafts: [
      {
        text: "Осіння пропозиція вже доступна.",
      },
      {
        text: "Осіння пропозиція також без ключового слова.",
      },
    ],
    decision: true,
    expected: {
      initialStatus: "approval_required",
      finalOutcome: "retry_limit_reached",
      finalAttempts: 2,
      finalHasDiscount: false,
      finalDraftExcludes: ["знижка", "discount"],
      generatorCalls: 2,
      trace: [
        "generator",
        "reviewer",
        "humanApproval",
        "humanApproval",
        "generator",
        "reviewer",
        "END",
      ],
    },
  },
  {
    id: "checkpoint-resume",
    description: "Checkpoint зберігає awaiting_approval state до resume з тим самим thread_id.",
    topic: "Ексклюзивна пропозиція",
    maxAttempts: 2,
    drafts: [
      {
        text: "Ексклюзивна пропозиція вже доступна.",
      },
      {
        text: "Ексклюзивна пропозиція зі знижкою 10% уже доступна.",
      },
    ],
    decision: true,
    expected: {
      initialStatus: "approval_required",
      finalOutcome: "approved",
      finalAttempts: 2,
      finalHasDiscount: true,
      finalDraftIncludes: "зниж",
      generatorCalls: 2,
      trace: [
        "generator",
        "reviewer",
        "humanApproval",
        "humanApproval",
        "generator",
        "reviewer",
        "END",
      ],
      checkpointState: {
        outcome: "awaiting_approval",
        attempts: 1,
      },
    },
  },
];
