export const PREPARED_INDEX_MODEL = "lesson-06-openrouter-educational-embedding-v1";

export interface PreparedDocumentChunk {
  chunkId: string;
  source: string;
  text: string;
  embedding: number[];
}

export interface PreparedIndex {
  embeddingModel: string;
  dimensions: number;
  chunks: PreparedDocumentChunk[];
}

export interface QueryEmbedding {
  model: string;
  embedding: number[];
}

const conceptTerms: string[][] = [
  ["розклад", "занят", "лекц", "вівтор", "четвер"],
  ["домаш", "завдан", "дз", "дедлайн", "термін", "pull request"],
  ["підтрим", "консультац", "ментор", "допомог"],
  ["оцін", "бал", "критері", "eval", "тест"],
  ["пам’ят", "пам'ят", "memory", "session", "сесі", "save_user_fact"],
  ["rag", "retrieval", "ретрив", "цитат", "схож", "similarity"],
];

export const preparedIndex: PreparedIndex = {
  embeddingModel: PREPARED_INDEX_MODEL,
  dimensions: conceptTerms.length,
  chunks: [
    {
      chunkId: "course-handbook-schedule",
      source: "course-handbook.md",
      text: "Синхронні заняття проходять щовівторка та щочетверга о 18:30. Запис публікується наступного дня.",
      embedding: [1, 0, 0, 0, 0, 0],
    },
    {
      chunkId: "course-handbook-homework",
      source: "course-handbook.md",
      text: "Домашнє завдання здається протягом семи календарних днів як Pull Request у навчальному репозиторії.",
      embedding: [0, 1, 0, 0, 0, 0],
    },
    {
      chunkId: "course-handbook-support",
      source: "course-handbook.md",
      text: "Запитання щодо практики публікуються в навчальному каналі підтримки. Щотижнева консультація відбувається у п’ятницю.",
      embedding: [0, 0, 1, 0, 0, 0],
    },
    {
      chunkId: "course-handbook-evaluation",
      source: "course-handbook.md",
      text: "Робота оцінюється за коректність, тести, читабельність і дотримання Definition of Done. Максимум становить 100 балів.",
      embedding: [0, 0, 0, 1, 0, 0],
    },
    {
      chunkId: "lesson-05-memory-facts",
      source: "lesson-05-memory.md",
      text: "Client-managed history передає messages на кожному ході, sliding window залишає останні завершені ходи, а save_user_fact зберігає лише синтетичні факти категорій displayName, preferredStack і learningGoal.",
      embedding: [0, 0, 0, 0, 1, 0],
    },
    {
      chunkId: "lesson-06-rag-refusal",
      source: "lesson-06-rag.md",
      text: "Ретривер обчислює косинусну схожість, відсікає чанки нижче similarity threshold і виконує code-level refusal, якщо релевантного контексту немає.",
      embedding: [0, 0, 0, 0, 0, 1],
    },
  ],
};

/**
 * Готовий навчальний query encoder постачається разом з індексом.
 * Під час практики ingestion і побудова document embeddings не реалізуються.
 */
export class PreparedIndexQueryEmbedder {
  public async embed(input: string): Promise<QueryEmbedding> {
    const normalizedInput = input.toLocaleLowerCase("uk-UA");
    const embedding = conceptTerms.map((terms) =>
      Number(terms.some((term) => normalizedInput.includes(term))),
    );

    return {
      model: PREPARED_INDEX_MODEL,
      embedding: normalize(embedding),
    };
  }
}

function normalize(vector: number[]): number[] {
  const magnitude = Math.sqrt(vector.reduce((sum, component) => sum + component ** 2, 0));

  if (magnitude === 0) {
    return vector;
  }

  return vector.map((component) => component / magnitude);
}
