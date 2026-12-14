# Lesson 10 OpenRouter — Content Review на LangGraph

Студентська робоча копія Lesson 10. Тут реалізовано типізований Content Review
workflow на LangGraph: генерація чернетки, перевірка правила, пауза для рішення
людини та відновлення того самого процесу за `thread_id`.

## Паспорт роботи

| Поле                            | Значення                                                                                  |
| ------------------------------- | ----------------------------------------------------------------------------------------- |
| Заняття                         | Lesson 10 — LangGraph                                                                     |
| Трек                            | OpenRouter                                                                                |
| STUDENT_BRANCH                  | `lesson-10-langgraph-openrouter`                                                          |
| Джерело                         | `lesson-10-langgraph-openrouter/starter/`                                                 |
| WORKSPACE                       | `my-dev/lesson-10-langgraph-openrouter/`                                                  |
| BASE_REF                        | `origin/lesson-10-langgraph-openrouter`                                                   |
| BASE_SHA                        | `defc0f8228cdbf3c3705b31fee087a955f0e6ee9` (`init lesson 10`)                             |
| HEAD на момент оновлення README | `bf96e75e99f70dc265a916c447098db0e47c2d87` (`refactor server.ts`)                         |
| Стан Git на 2026-12-14          | 5 комітів після `BASE_SHA`; 11 нових файлів (eval, demo, smoke, тести) ще не додані в Git |

Усі команди нижче виконуються з кореня fork, де лежить `package.json`. Папка
`my-dev/lesson-10-langgraph-openrouter/` не є автономним проєктом: вона
використовує кореневі залежності, `tsconfig.lesson-10.my-openrouter.json` і
допоміжні скрипти репозиторію.

## Документація заняття

- [README заняття](../../lesson-10-langgraph-openrouter/README.md)
- [Домашнє завдання](../../lesson-10-langgraph-openrouter/homework.md)
- [Маршрут студента](../../lesson-10-langgraph-openrouter/student-guide.md)
- [Гайд starter](../../lesson-10-langgraph-openrouter/starter-code-guide.md)
- [Roadmap реалізації](../../lesson-10-langgraph-openrouter/roadmap-code-guide.md)
- [Гайд міграції](../../lesson-10-langgraph-openrouter/dev-migration-guide.md)

## Що зроблено

### 1. Граф Content Review

Створено `src/services/content-review-graph.ts`:

- `StateSchema` з полями `topic`, `draft`, `hasDiscount`, `feedback`,
  `attempts`, `maxAttempts`, `outcome`;
- вузли `generator`, `reviewer` і `humanApproval`;
- перехід `START → generator → reviewer`;
- умовна маршрутизація після перевірки: `approved` або
  `retry_limit_reached` завершують граф, `awaiting_approval` веде до
  `humanApproval`;
- `interrupt()` з payload `kind: "retry_draft"`, чернеткою, feedback, номером
  спроби та лімітом;
- `Command` для resume: `shouldRetry: true` повертає в `generator`,
  `shouldRetry: false` завершує процес зі статусом `rejected`;
- `ContentReviewService` з методами `start`, `resume`, `inspect`;
- перевірка окремого слова «знижка» або «discount» (входження всередині іншого
  слова не зараховується);
- `threadId` довжиною 1–80 символів, `maxAttempts` — ціле число 1–10,
  `recursionLimit` за замовчуванням 12;
- `MemorySaver` для checkpointів у межах поточного Node.js процесу.

### 2. Генератор чернеток через OpenRouter

Додано `src/services/openrouter-draft-generator.ts`:

- використовує успадкований `OPENROUTER_MODEL` і спільний Responses API client;
- передає тему, номер спроби та feedback попередньої перевірки;
- не додає окремої моделі або fallback-списку для Content Review;
- перевіряє статуси `failed`, `incomplete`, відмову моделі (refusal) та
  порожню відповідь;
- збирає `inputTokens`, `outputTokens`, `totalTokens`, фактичну модель і
  latency через `onResponse`.

### 3. HTTP API

У `src/app.ts` додано два маршрути:

| Метод і шлях                                            | Призначення                                     |
| ------------------------------------------------------- | ----------------------------------------------- |
| `POST /api/workflows/content-review`                    | Запустити новий workflow у заданому `thread_id` |
| `POST /api/workflows/content-review/:threadId/decision` | Передати рішення `shouldRetry` і відновити граф |

Стартовий запит приймає `topic`, `maxAttempts` (за замовчуванням 2) і
необов'язковий `threadId`. Якщо `threadId` не передано, сервер генерує UUID.
Відповідь має статус:

- `200` — workflow завершено;
- `202` — потрібне рішення людини (`approval_required`);
- `400` — невалідний вхід;
- `404` — невідомий `thread_id` або він уже не очікує рішення;
- `422` — перевищено `recursionLimit`;
- `502` — помилка виконання або генерації;
- `503` — Content Review workflow не налаштований.

Під час розриву HTTP-з'єднання виконання графа скасовується через
`AbortController`.

### 4. Runtime і server

- `src/runtime.ts`: додано `createLesson10OpenRouterRuntime`, який розширює
  Lesson 09 runtime і підключає `ContentReviewService`.
- `src/server.ts`: додано `startLesson10Server`; основний entrypoint тепер
  запускає Lesson 10 runtime.
- Успадковані маршрути, Report Workflow, Agents SDK, memory, RAG, MCP та
  налаштування `OPENROUTER_MODEL_FAST`/`OPENROUTER_MODEL_MAIN` збережено.

### 5. Демонстрації, eval і smoke

- `src/demo-content-review.ts` — live-демонстрація повного циклу.
- `scripts/run-content-review-live-demo.ts` — запуск workflow через реальний
  runtime, збір usage/latency/cost і санітизація повідомлень про помилки.
- `scripts/smoke-content-review-graph.ts` — локальний HTTP smoke із синтетичним
  генератором, без API key і мережі.
- `scripts/verify-content-review-catalog.ts` — перевірка публічних метаданих
  моделі в OpenRouter catalog.
- `evals/content-review-dataset.ts` — п'ять сценаріїв: звичайне схвалення,
  повтор після approval, відмова людини, досягнення ліміту спроб і resume з
  checkpoint.
- `evals/evaluate-content-review.ts` — офлайн-перевірка стану, trace, кількості
  викликів генератора, переданого feedback і checkpoint.
- `evals/run-content-review.ts` — запуск офлайн eval.
- `evals/live-content-review.ts` і
  `evals/live-content-review-application.ts` — live eval через справжній HTTP
  server на ефемерному порту з перевіркою health, невалідного входу,
  start/resume та фактичних provider-метрик.

### 6. Тести

Додано окремі unit та integration перевірки для графа, HTTP-маршрутів,
генератора, runtime-моделі, eval-набору й live eval. Разом із успадкованими
тестами Lesson 09 кандидатна копія містить 378 тестів.

## Як працює граф

```text
START
  │
  ▼
generator ──► reviewer
                 │
                 ├── approved / retry_limit_reached ──► END
                 │
                 └── awaiting_approval ──► humanApproval
                                                │
                              shouldRetry=true  │  shouldRetry=false
                                                ▼
                                            generator / END (rejected)
```

`MemorySaver` зберігає checkpoint у пам'яті поточного Node.js процесу. Resume
працює лише поки процес живий; після перезапуску server стан втрачається.
Міжпроцесне або постійне сховище в цій практиці не реалізоване.

## Команди

Перевірки, які не звертаються до OpenRouter:

```bash
yarn student:test 10 openrouter
yarn student:eval 10 openrouter
yarn student:build 10 openrouter
yarn student:check 10 openrouter
```

Локальний HTTP smoke без API key:

```bash
node scripts/run-tsx-entrypoint.mjs \
  my-dev/lesson-10-langgraph-openrouter/scripts/smoke-content-review-graph.ts
```

Запуск застосунку з кореневим `.env`:

```bash
yarn student:dev 10 openrouter
```

Server слухає `http://localhost:3000`. Для live-запитів у кореневому `.env`
потрібен `OPENROUTER_API_KEY`; ключ не потрібно додавати в `my-dev/` або Git.

Приклад старту workflow:

```bash
curl -X POST http://localhost:3000/api/workflows/content-review \
  -H "Content-Type: application/json" \
  -d '{"topic":"Нова колекція одягу","maxAttempts":2,"threadId":"content-review-1"}'
```

Якщо відповідь має HTTP `202` і `status: "approval_required"`, продовжити той
самий процес:

```bash
curl -X POST http://localhost:3000/api/workflows/content-review/content-review-1/decision \
  -H "Content-Type: application/json" \
  -d '{"shouldRetry":true}'
```

Після схвалення очікується HTTP `200`, `status: "completed"` і
`state.outcome: "approved"`.

Необов'язкові live-команди (потребують мережі та/або ключа):

```bash
node scripts/run-tsx-entrypoint.mjs \
  my-dev/lesson-10-langgraph-openrouter/scripts/run-content-review-live-demo.ts

node scripts/run-tsx-entrypoint.mjs \
  my-dev/lesson-10-langgraph-openrouter/evals/live-content-review.ts

node scripts/run-tsx-entrypoint.mjs \
  my-dev/lesson-10-langgraph-openrouter/scripts/verify-content-review-catalog.ts
```

## Результати перевірок

Станом на 2026-12-14:

| Перевірка                          | Результат                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `yarn student:test 10 openrouter`  | PASS: 378 passed, 0 failed, 0 todo, 0 skipped                                                          |
| `yarn student:eval 10 openrouter`  | PASS: Content Review 5/5; успадковані eval-набори також PASS                                           |
| `yarn student:check 10 openrouter` | PASS: completion, typecheck, lint, format, candidate tests, canonical acceptance, offline eval і build |
| Локальний HTTP smoke               | PASS: health=200, invalid-input=400, start=202 → resume=200, attempts=2                                |
| Live demo / live eval              | NOT RUN: не запускалися в цій сесії; потрібні ключ і мережа                                            |
| OpenRouter catalog verification    | NOT RUN: потребує мережевого запиту до OpenRouter                                                      |

`student:check` також прогнав 378 canonical-тестів проти вихідного коду
кандидата. Це підтверджує offline-контракт, але не замінює live-перевірку
адаптера OpenRouter.

## Відомі обмеження

- Checkpoint живе лише в пам'яті процесу; після restart `thread_id` більше не
  відновлюється.
- Немає UI: взаємодія лише через HTTP API.
- Правило перевірки навмисно просте — окреме слово «знижка» або «discount»;
  воно не оцінює зміст тексту.
- Немає координації між кількома інстансами для того самого `thread_id`.
- Live-поведінка OpenRouter у цьому запуску не перевірялася; офлайн eval і
  recorded fixtures не доводять доступність провайдера.

## Потрібні кореневі файли

Змін у корені репозиторію не додано. Для запуску використовуються наявні:

- `package.json` і `yarn.lock`;
- `node_modules/`;
- `tsconfig.lesson-10.my-openrouter.json`;
- `scripts/run-tsx-entrypoint.mjs`, `scripts/student-workspace.ts` та інші
  допоміжні скрипти;
- локальний `.env` (тільки для `student:dev` і live-команд, не для Git).
