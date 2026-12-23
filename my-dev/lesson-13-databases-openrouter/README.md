# Lesson 13 OpenRouter — PostgreSQL, pgvector і контрольований каталог

Студентська робоча копія Lesson 13. Поверх успадкованої безпекової основи
Lesson 12 додано контрольований доступ агента до каталогу товарів у
PostgreSQL: таблицю `products` з `embedding vector(1536)`, окремі ролі
читання й запису, типізовані read-tools, write-tool лише після human
approval, а також durable checkpoints і pending approval у PostgreSQL.

## Паспорт роботи

| Поле           | Значення                                                                                                                                                                                                                                                                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Заняття        | Lesson 13 — PostgreSQL та pgvector                                                                                                                                                                                                                                                                                                                     |
| Трек           | OpenRouter                                                                                                                                                                                                                                                                                                                                             |
| STUDENT_BRANCH | `lesson-13-databases-openrouter`                                                                                                                                                                                                                                                                                                                       |
| Джерело        | `lesson-13-databases-openrouter/starter/`                                                                                                                                                                                                                                                                                                              |
| WORKSPACE      | `my-dev/lesson-13-databases-openrouter/`                                                                                                                                                                                                                                                                                                               |
| BASE_REF       | `origin/lesson-12-security-openrouter`                                                                                                                                                                                                                                                                                                                 |
| BASE_SHA       | `08f399ae32360313668d1a7512bf6ff5aaf8197c` (`update readme.md`)                                                                                                                                                                                                                                                                                        |
| Стан Git       | гілка опублікована в `origin/lesson-13-databases-openrouter`, `HEAD` = `523710527bf426dd1bc89675f6c7d0aef463a33a` (`homework is done`); незакомічені зміни: оновлений README і перенесення `docker-compose.yml` та `db/` з кореня в WORKSPACE (`db/` індексовано як rename, `docker-compose.yml` ще не додано до індексу); commit/push не виконувалися |

Усі команди нижче запускаються з кореня fork, де лежить `package.json`. Папка
`my-dev/lesson-13-databases-openrouter/` не є автономним проєктом: вона
використовує кореневі залежності, `tsconfig.lesson-13.my-openrouter.json` і
допоміжні скрипти репозиторію.

## Документація заняття

- [README заняття](../../lesson-13-databases-openrouter/README.md)
- [Домашнє завдання](../../lesson-13-databases-openrouter/homework.md)
- [Гайд студента](../../lesson-13-databases-openrouter/student-guide.md)
- [Огляд starter](../../lesson-13-databases-openrouter/starter-code-guide.md)
- [Roadmap реалізації](../../lesson-13-databases-openrouter/roadmap-code-guide.md)
- [Гайд міграції](../../lesson-13-databases-openrouter/dev-migration-guide.md)

## Що зроблено

Успадковані Content Review, Report Workflow, RAG та security-шар Lesson 12 не
переписувалися. Зміни в успадкованих entrypoints точкові: durable
`PostgresSaver` вмикається лише для runtime/HTTP/live-demo через
`durableAgentCheckpoints: true`, тоді як unit-тести й offline-перевірки
залишаються на `MemorySaver`.

Дельта Lesson 13 у WORKSPACE — 33 файли в коміті `5237105`: 26 файлів
реалізації (`src/`, `scripts/`, `evals/`, `integration-tests/`) і 7 нових
unit-тестів. З них 4 файли — модифікації успадкованих entrypoints
(`src/runtime.ts`, `src/server.ts`, `src/demo-security.ts`,
`scripts/run-content-review-live-demo.ts`), решта — нові файли.

### Контракти, БД і репозиторій

- **`src/catalog-contracts.ts`** — strict Zod-схеми: ліміт результатів
  `1..20`, категорія, `maxPriceCents`, `inStockOnly`, `productId`, reason,
  permission-и `catalog:read` / `catalog:write`, модель
  `openai/text-embedding-3-small` і розмірність `1536`.
- **`src/catalog-database-env.ts`** — валідація чотирьох URL
  (`LESSON13_OPENROUTER_ADMIN/READ/WRITE/AGENT_DATABASE_URL`) і розмірності
  embedding; для live-команд читає кореневий `.env`.
- **`src/catalog-database.ts`** — окремі пули для admin, read, write ролей,
  перевірка фактичного `current_user` і закриття пулів.
- **`src/catalog-repository.ts`** — `PostgresCatalogRepository`: усі значення
  передаються SQL-параметрами; `tenant_id` завжди з trusted context.
  Семантичний пошук сортує за `embedding <=> $1::vector ASC`, фільтрує за
  `embedding_model`, категорією, ціною та наявністю. Зміна залишку — лише
  `stock` у транзакції з `SELECT ... FOR UPDATE`. Окремий
  `PostgresCatalogEmbeddingStore` для seed.
- **`src/catalog-embeddings.ts`** — `OpenRouterEmbeddingProvider`
  (OpenAI-сумісний embeddings endpoint, 1536 вимірів, перевірка вектора).
  Детермінований offline-провайдер для тестів лежить окремо в
  `src/testing/deterministic-embeddings.ts`.
- **`src/catalog-tools.ts`** — чотири інструменти з allowlist:
  `get_products_by_category`, `search_products_semantically`,
  `get_inventory_summary` (читання) і `update_product_stock` (запис).
  Аргументи моделі не містять tenant чи прав; перевірка permission-ів і
  контексту виконується до запиту. Помилки драйвера й SQL не повертаються
  моделі — лише безпечний код `catalog_unavailable` або `forbidden`.
- **`src/catalog-agent.ts`** — `SecuredCatalogAgent`: write завжди проходить
  через `interrupt()` і pending-запис із actor, tenant, permissions та дією.
  Перед resume повторно перевіряються той самий principal, permissions і
  товар; `claimDecision` не дає виконати рішення двічі. Чужий caller не може
  прочитати чи очистити pending, а невизначений стан після claim блокується
  як indeterminate без автоматичного повтору side effect.
- **`src/approval-store.ts`** — `CatalogApprovalStore`,
  `InMemoryCatalogApprovalStore` для unit-тестів і
  `PostgresCatalogApprovalStore` для таблиці
  `lesson13_openrouter_runtime.catalog_pending_approvals`.
- **`src/agent-runtime.ts`** — фабрики `PostgresSaver` для трьох ізольованих
  схем checkpoint-ів (`lesson13_openrouter_catalog_checkpoints`,
  `lesson13_openrouter_content_review_checkpoints`,
  `lesson13_openrouter_security_checkpoints`) і fail-closed перевірка
  runtime-ролі `catalog_agent_runtime` (наявність таблиць, grants, відсутність
  `CREATE` і привілейованих ролей).
- **`src/thread-lock.ts`** — `PostgresThreadLock` на advisory locks
  (`pg_try_advisory_lock`) для серіалізації одного thread між інстансами.
- **`src/catalog-demo.ts`** — детерміноване offline-демо каталогу через
  справжні пули, `PostgresSaver` і approval store; `--live` вмикає OpenRouter
  окремо.
- **`src/testing/catalog-database-fixture.ts`** — скидання тестових даних із
  `db/seed.sql` для eval та інтеграційних тестів.

### Скрипти, eval і тести

- **`scripts/migrate-catalog.ts`** — адміністративна міграція
  `db/migrations/001_catalog.sql` і виклик setup checkpoint-ів.
- **`scripts/setup-agent-checkpoints.ts`** — `PostgresSaver.setup` для трьох
  схем, застосування `db/migrations/002_agent_runtime.sql`, видача
  `CONNECT` і перевірка grants для `catalog_agent_runtime`.
- **`scripts/seed-catalog.ts`** — застосування `db/seed.sql` і заповнення
  embeddings (offline детерміновано, `--live` — через OpenRouter).
- **`evals/catalog-dataset.ts`**, **`evals/catalog-run.ts`** — offline eval із
  7 кейсів: структурована категорія, семантичний порядок, комбіновані
  metadata-фільтри, порожній результат, SQL-injection як дані, tenant
  isolation і cross-tenant category scope. Мережевих викликів немає.
- **`tests/catalog-*.test.ts`**, **`tests/thread-lock.test.ts`** — 7 нових
  unit-наборів: контракти, env, embeddings, репозиторій, tools, approval і
  resume агентом, thread lock.
- **`integration-tests/postgres-catalog.test.ts`** — справжні запити до
  PostgreSQL/pgvector: схема й ролі, embedding space, параметризований пошук,
  cosine distance, metadata-фільтри, tenant isolation, транзакційний запис
  stock, заборона запису reader-роллю, `statement_timeout`.
- **`integration-tests/agent-checkpoints.test.ts`** і
  **`integration-tests/catalog-approval-restart-worker.ts`** — міжпроцесний
  сценарій: процес A створює pending approval і завершується, новий процес B
  із новим pool відновлює thread, затверджує дію та перевіряє запис і
  очищення; також перевіряються ізоляція схем checkpoint-ів і серіалізація
  thread.

## Потік виконання

```text
trusted authContext (actorUserId, tenantId, permissions)
  → модель пропонує виклик дозволеного tool
  → strict Zod-схема аргументів
  → перевірка permission у runtime context (не з аргументів моделі)
  → параметризований SQL із tenant_id = $tenant
  ├─ read-tools → безпечна JSON-відповідь через output guardrail
  └─ update_product_stock → interrupt() + pending approval у PostgreSQL
       → resume тим самим actor/tenant/permissions
       → повторна перевірка доступу й товару → claim → запис stock
       → очищення pending і checkpoint
```

## Стан завершеності

Блокерів немає: усі чотири обов'язкові файли Lesson 13
(`docker-compose.yml`, `db/migrations/001_catalog.sql`,
`db/migrations/002_agent_runtime.sql`, `db/seed.sql`) перенесено з кореня
репозиторію в `my-dev/lesson-13-databases-openrouter/`. Після цього
`yarn student:eval 13 openrouter`, `yarn student:check 13 openrouter` і
integration-тести проходять на одноразовій PostgreSQL.

Перенесення файлів і оновлений README поки не закомічені; для здачі їх треба
додати до коміту.

## Команди

Локальні перевірки без PostgreSQL:

```bash
yarn typecheck:my:lesson13:openrouter
yarn lint:my:lesson13:openrouter
yarn format:check:my:lesson13:openrouter
yarn student:test 13 openrouter
yarn student:build 13 openrouter
```

Перевірки з одноразовою PostgreSQL (див. точний setup у
[гайді міграції](../../lesson-13-databases-openrouter/dev-migration-guide.md#ізольована-postgresql-для-studentcheck-та-studenteval)):
у тому самому shell задайте `STUDENT_TEST_DATABASE_DISPOSABLE=1`,
`COURSE_TEST_DATABASE_PORT=55434` і чотири
`LESSON13_OPENROUTER_*_DATABASE_URL`, після чого:

```bash
yarn db:lesson13:openrouter:migrate
yarn student:eval 13 openrouter
yarn student:check 13 openrouter
yarn vitest run --maxWorkers=1 --fileParallelism=false my-dev/lesson-13-databases-openrouter/integration-tests
```

Окреме offline-демо каталогу (потребує запущеної БД із застосованими
міграціями та seed; не входить до обов'язкових перевірок):

```bash
node scripts/run-tsx-entrypoint.mjs my-dev/lesson-13-databases-openrouter/src/catalog-demo.ts
```

Необов'язковий live-режим (`--live` для `catalog-demo.ts` або
`scripts/seed-catalog.ts`) потребує `OPENROUTER_API_KEY` у кореневому `.env`,
мережі та може спричинити платні виклики OpenRouter.

## Результати перевірок

Станом на 2026-12-23:

| Перевірка                                                                                                        | Результат                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `yarn typecheck:my:lesson13:openrouter`                                                                          | PASS                                                                                                                                                                                                                                                                                      |
| `yarn lint:my:lesson13:openrouter`                                                                               | PASS                                                                                                                                                                                                                                                                                      |
| `yarn format:check:my:lesson13:openrouter`                                                                       | PASS                                                                                                                                                                                                                                                                                      |
| `yarn student:test 13 openrouter`                                                                                | PASS: 513 passed, 0 failed, 0 todo, 0 skipped (ізольована копія кандидата, без PostgreSQL)                                                                                                                                                                                                |
| `yarn student:build 13 openrouter`                                                                               | PASS: isolated build, тимчасовий output видалено                                                                                                                                                                                                                                          |
| `yarn db:lesson13:openrouter:migrate` (одноразова БД `127.0.0.1:55434`)                                          | PASS: `Міграцію Lesson 13 OpenRouter застосовано.` (еталонний admin-скрипт для підготовки тестової БД)                                                                                                                                                                                    |
| `yarn student:eval 13 openrouter`                                                                                | PASS: успадковані offline-набори (Baseline 12/12, Security 12/12, fingerprint `1f4c271f34f7f389`) і каталоговий eval 7/7; deterministic offline, 0 модельних/мережевих викликів                                                                                                           |
| `yarn student:check 13 openrouter`                                                                               | PASS: source completion, typecheck, lint, format, 513 candidate tests, canonical acceptance (513 tests), offline eval (12/12 baseline, 12/12 security, 7/7 catalog), isolated build; completion: 30 source-rebound cases, 29 inherited eval cases, two offline profiles, local HTTP smoke |
| `yarn vitest run --maxWorkers=1 --fileParallelism=false my-dev/lesson-13-databases-openrouter/integration-tests` | PASS: 2 test files, 16 passed (16) на одноразовій PostgreSQL `127.0.0.1:55434`, включно з міжпроцесним відновленням pending approval                                                                                                                                                      |
| `catalog-demo.ts` (offline)                                                                                      | NOT RUN у цій сесії                                                                                                                                                                                                                                                                       |
| Live seed / live demo / live OpenRouter                                                                          | NOT RUN: зовнішні виклики не виконувалися; потребують ключа й мережі та не входять до обов'язкової частини                                                                                                                                                                                |

## Відомі обмеження

- Offline embedding-и детерміновані й не є векторами OpenRouter; live-режим
  окремо не перевірявся.
- Pending approval зберігається в одному записі на thread; після
  `decision_started` повторний resume повертає indeterminate-помилку, а запис
  лишається для ручної перевірки без автоматичного повтору side effect.
- `InMemoryCatalogApprovalStore` і `MemorySaver` призначені лише для
  unit-тестів; runtime fail-closed вимагає попереднього адміністративного
  setup checkpoint-схем і grants.
- Advisory thread lock діє в межах одного PostgreSQL-кластера й утримується
  сесією; для нього виділено окремий пул.
- Успадковані обмеження Lesson 12 лишаються чинними: security facade
  охоплює власний action flow, а не всі успадковані HTTP-маршрути; input
  guardrail є евристикою й не замінює authorization.

## Потрібні кореневі файли

WORKSPACE не є автономним проєктом: команди запускаються з кореня fork і
використовують наявні файли курсу та спільні залежності:

- `package.json`, `yarn.lock`, `node_modules/`;
- `tsconfig.lesson-13.my-openrouter.json` і `tsconfig.lesson-13*.json`;
- `scripts/run-tsx-entrypoint.mjs`, `scripts/student-workspace.ts`,
  `scripts/lesson13-openrouter-contract.ts`,
  `scripts/verify-lesson13-openrouter-completion.ts`;
- кореневий `.env` — лише для необов'язкових live-команд, не для Git.

Власних нових файлів у корені немає. Файли налаштування БД Lesson 13
(`docker-compose.yml`, `db/migrations/001_catalog.sql`,
`db/migrations/002_agent_runtime.sql`, `db/seed.sql`) перенесено з кореня в
`my-dev/lesson-13-databases-openrouter/`
