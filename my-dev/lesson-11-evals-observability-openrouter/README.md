# Lesson 11 OpenRouter — Evals та Observability

Студентська робоча копія Lesson 11. Поверх успадкованого Content Review
workflow з Lesson 10 додано eval-шар: типізований dataset, adapter до
справжнього `ContentReviewService`, deterministic graders, LLM-as-a-Judge,
окремі agent/judge спостереження та порівняння профілів `fast` і `main`.

## Паспорт роботи

| Поле                   | Значення                                                                                                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Заняття                | Lesson 11 — Evals та Observability                                                                                                                                                |
| Трек                   | OpenRouter                                                                                                                                                                        |
| STUDENT_BRANCH         | `lesson-11-evals-observability-openrouter`                                                                                                                                        |
| Джерело                | `lesson-11-evals-observability-openrouter/starter/`                                                                                                                               |
| WORKSPACE              | `my-dev/lesson-11-evals-observability-openrouter/`                                                                                                                                |
| BASE_REF               | `origin/lesson-11-evals-observability-openrouter`                                                                                                                                 |
| BASE_SHA               | `040027f72a3abee57ccf23a52fad1c891cf254c4` (`lesson11 init`)                                                                                                                      |
| Стан Git на 2026-12-18 | 26 нових файлів дельти (15 файлів реалізації/eval/scripts і 11 тестів) ще не додані в Git; README оновлено; `src/testing/scripted-report-model.ts` узгоджено з Lesson 10 solution |

Усі команди нижче запускаються з кореня fork, де лежить `package.json`. Папка
`my-dev/lesson-11-evals-observability-openrouter/` не є автономним проєктом:
вона використовує кореневі залежності, `tsconfig.lesson-11.my-openrouter.json`
та допоміжні скрипти репозиторію.

## Документація заняття

- [README заняття](../../lesson-11-evals-observability-openrouter/README.md)
- [Домашнє завдання](../../lesson-11-evals-observability-openrouter/homework.md)
- [Маршрут студента](../../lesson-11-evals-observability-openrouter/student-guide.md)
- [Гайд starter](../../lesson-11-evals-observability-openrouter/starter-code-guide.md)
- [Roadmap реалізації](../../lesson-11-evals-observability-openrouter/roadmap-code-guide.md)
- [Гайд міграції](../../lesson-11-evals-observability-openrouter/dev-migration-guide.md)

## Що зроблено

Успадковані граф, `ContentReviewService`, HTTP-маршрути, генератор і
`resolveModel` не переписувалися. Нова дельта додає:

- **Dataset** — `evals/observability-cases.ts`: 12 runtime-валідованих кейсів
  з унікальними ID, 4 rubric-кейси та 2 негативні Human-in-the-loop сценарії.
- **Adapter** — `src/agent-adapter.ts`: викликає успадкований
  `ContentReviewService`, сам проходить `start`/`resume` за
  `humanDecisions`, рахує виклики генератора та agent latency.
- **Deterministic graders** — `src/graders.ts`: перевіряють outcome, діапазон
  спроб, `hasDiscount`, кількість викликів генератора, спожиті рішення й
  обов'язкові/заборонені фрагменти чернетки.
- **LLM-as-a-Judge** — `src/judge.ts`: `OpenRouterQualityJudge` зі
  структурованим JSON-виводом і Zod-валідацією; викликається лише для
  rubric-кейсів після успішної deterministic перевірки.
- **Evaluator** — `src/evaluator.ts`: статуси `passed` / `failed` / `errored`,
  окремі agent і judge метрики, fingerprint dataset, success-rate gate і
  бюджет.
- **Observability** — `src/observed-openrouter-client.ts`,
  `src/model-observation.ts`, `src/pricing.ts`, `src/report.ts`: обгортка
  Responses API, збір usage/cache/model/latency і порівняльний звіт.
- **Offline fixtures і runner** — `src/offline-fixtures.ts`,
  `evals/run-observability.ts`: відтворюваний offline прогін для `fast` і
  `main` без мережі.
- **Допоміжні скрипти** — `scripts/run-live-demo.ts` (один rubric-кейс через
  live OpenRouter) і `scripts/verify-openrouter-catalog.ts` (перевірка
  публічних метаданих моделі; потребує мережі).
- **Тести** — 11 нових тестових файлів; разом з успадкованими тестами Lesson 10
  кандидатна копія містить 447 тестів.

### Dataset і режим оцінювання

Схема `contentReviewEvalCaseSchema` перевіряє ID, тему, `maxAttempts`,
`humanDecisions`, `expected`, optional `liveExpected`, optional
`qualityRubric` і tags. Окремо перевіряються узгодженість очікувань з
`humanDecisions` та `maxAttempts`, унікальність ID і критеріїв rubric.

Кейс `retry-limit-generic-course-promo` має додаткове поле `liveExpected`:

- **offline** очікує дві невдалі спроби та `retry_limit_reached` без знижки,
  з назвою TypeStart в обох чернетках;
- **live** допускає `approved` з першої або другої спроби лише за наявності
  знижки й назви TypeStart.

Режим (`live` або `offline-fixture`) передається grader явно. Інші 11 кейсів
використовують звичайне `expected`. Поріг success rate — 70%.

### Порядок обробки кейсу

```text
dataset case
  │
  ▼
ContentReviewEvalAdapter ──► успадкований ContentReviewService
  │                           start → (resume за humanDecisions)
  ▼
deterministic grader ──► failed (порушення очікувань)
  │
  ├─ немає qualityRubric ──► passed / failed
  │
  └─ qualityRubric ──► OpenRouterQualityJudge ──► passed / failed
                                                   або errored (технічний збій)
```

`failed` означає невиконаний критерій або відмову rubric. `errored` означає
виняток виконання чи валідації судді. Judge не викликається, якщо
deterministic перевірка вже провалилася.

### Observability, cache і cost

`createObservedOpenRouterClient` обгортає `responses.create` та фіксує для
кожного виклику `kind` (`agent` або `judge`), requested/resolved model,
`serviceTier`, usage, provider-reported cost і latency. Відсутні поля стають
`null`/`unavailable`, а не нулями; явний нуль зберігається як виміряний нуль.

- `inputTokens`, `outputTokens`, `totalTokens` агрегуються лише за повного
  usage кожного очікуваного виклику.
- `cachedTokens` і `cacheWriteTokens` обчислюються незалежно: відсутність
  cache-write не приховує відомий cache-read.
- `cacheHitRate` дорівнює `cachedTokens / inputTokens`, якщо обидва відомі.
- Provider-reported cost використовується як фактичне значення. Оцінка за
  тарифною таблицею можлива лише за повного usage, відомого pricing,
  `serviceTier: "default"` і повної кількості спостережень; вона позначається
  як estimate.
- В offline-режимі usage, cache і cost позначаються `unavailable`; причина —
  `OFFLINE_FIXTURE_HAS_NO_PROVIDER_USAGE`. Latency при цьому вимірюється
  локально для scripted-виконання.

### Judge

`OpenRouterQualityJudge` надсилає rubric і чернетку як дані, а не інструкції,
та вимагає Structured Output за strict JSON schema. Відповідь проходить дві
Zod-схеми: wire-схему (`score`, `summary`, `failedCriteria`) і підсумкову
результативну схему з локально обчисленим `passed`.

- `score` — ціле 1–5; `passed = score >= passThreshold`.
- Для пройденої rubric `failedCriteria` має бути порожнім.
- Для непройденої rubric `failedCriteria` має містити хоча б один точний
  критерій із rubric; сторонні критерії відхиляються.
- Статуси `failed`, `incomplete`, refusal, порожня чи не-JSON відповідь
  перетворюються на `JudgeResultValidationError`.
- Маршрутизація судді фіксована: `provider.sort = "price"` і
  `prompt_cache_key = "lesson-11-judge-v1"`.

### Fast/main comparison

`resolveEvaluationModels` використовує успадкований локальний `resolveModel`:

| Профіль | `provider.sort` | `prompt_cache_key`  |
| ------- | --------------- | ------------------- |
| `fast`  | `throughput`    | `lesson-11-fast-v1` |
| `main`  | `price`         | `lesson-11-main-v1` |

Обидва профілі запускаються на тому самому dataset fingerprint
(`63b185f2435dfba2`) і rubric. Звіт містить фактичні requested/resolved
model, `provider.sort`, boolean наявності cache key та повний SHA-256
fingerprint ключа; значення ключа не друкується. Відсутній/порожній ключ
позначається `unavailable`. Sticky routing ізолює профілі, але cache hit не
гарантується.

## Команди

Локальні offline перевірки:

```bash
yarn typecheck:my:lesson11:openrouter
yarn lint:my:lesson11:openrouter
yarn format:check:my:lesson11:openrouter
yarn student:test 11 openrouter
yarn student:eval 11 openrouter
yarn student:check 11 openrouter
```

Окремий offline запуск observability runner:

```bash
node scripts/run-tsx-entrypoint.mjs \
  my-dev/lesson-11-evals-observability-openrouter/evals/run-observability.ts --offline
```

Практика Lesson 11 не потребує окремого HTTP server: eval runner викликає
workflow у тому самому процесі. Успадкований server Lesson 10 залишається без
нових маршрутів.

Необов'язкові live-команди (потребують `OPENROUTER_API_KEY` у кореневому
`.env`, мережі та можуть мати ненульову вартість):

```bash
node scripts/run-tsx-entrypoint.mjs \
  my-dev/lesson-11-evals-observability-openrouter/evals/run-observability.ts --live

node scripts/run-tsx-entrypoint.mjs \
  my-dev/lesson-11-evals-observability-openrouter/scripts/run-live-demo.ts

node scripts/run-tsx-entrypoint.mjs \
  my-dev/lesson-11-evals-observability-openrouter/scripts/verify-openrouter-catalog.ts
```

## Результати перевірок

Станом на 2026-12-18:

| Перевірка                                  | Результат                                                                                                                                          |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `yarn typecheck:my:lesson11:openrouter`    | PASS                                                                                                                                               |
| `yarn lint:my:lesson11:openrouter`         | PASS                                                                                                                                               |
| `yarn format:check:my:lesson11:openrouter` | PASS                                                                                                                                               |
| `yarn student:test 11 openrouter`          | PASS: 447 passed, 0 failed, 0 todo, 0 skipped                                                                                                      |
| Offline observability runner               | PASS: exit 0; `fast` і `main` — 12/12 passed, 0 failed, 0 errored, 100%; fingerprint `63b185f2435dfba2`; offline tokens/cache/cost — `unavailable` |
| `yarn student:eval 11 openrouter`          | PASS: observability offline для обох профілів та успадковані eval-набори                                                                           |
| `yarn student:check 11 openrouter`         | PASS: source completion, typecheck, lint, format, candidate tests, canonical acceptance, offline eval і build пройшли                              |
| Live runner / live demo                    | NOT RUN: не запускалися в цій сесії; потрібні ключ і мережа                                                                                        |
| OpenRouter catalog verification            | NOT RUN: потребує мережевого запиту до OpenRouter                                                                                                  |

### Узгодження успадкованого файлу

`yarn student:check 11 openrouter` проходить після приведення
`src/testing/scripted-report-model.ts` байтово до
`lesson-10-langgraph-openrouter/solution/src/testing/scripted-report-model.ts`
(200 рядків). Completion gate порівнює цей успадкований файл із Lesson 10
solution, тоді як канонічний Lesson 11 starter/solution містить іншу
227-рядкову версію; без узгодження gate повертав
`source-bound Lesson 10 foundation drift: src/testing/scripted-report-model.ts`.

## Відомі обмеження

- Offline fixtures і recorded judge не доводять live-поведінку OpenRouter,
  фактичний usage, cache hit або cost.
- Cache hit є спостереженням, а не гарантією; `prompt_cache_key` лише ізолює
  sticky-маршрутизацію профілів.
- Checkpoint Content Review і надалі живе в `MemorySaver` у пам'яті процесу:
  restart server втрачає стан `thread_id`.
- Deterministic rule перевіряє лише формальний контракт (outcome, спроби,
  фрагменти, ліміт викликів); якість вільного тексту оцінює judge лише для
  rubric-кейсів.
- Live-запити надсилають синтетичні дані провайдеру й можуть мати вартість;
  без ключа доступний лише offline режим.

## Потрібні кореневі файли

Змін у корені репозиторію не додано. Для роботи використовуються наявні:

- `package.json` і `yarn.lock`;
- `node_modules/`;
- `tsconfig.lesson-11.my-openrouter.json`;
- `scripts/run-tsx-entrypoint.mjs` та інші допоміжні скрипти;
- локальний `.env` (тільки для live-команд, не для Git).
