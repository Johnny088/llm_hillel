# Lesson 12 OpenRouter — Security Agent

Студентська робоча копія Lesson 12. Поверх успадкованого Content Review
workflow з Lesson 11 додано окремий security layer: strict-перевірку tool
proposals, tenant/resource/permission authorization, human approval для
публікації, fail-closed input/output guardrails, redaction, audit log і
перевірку MCP manifest.

## Паспорт роботи

| Поле           | Значення                                                                                                                               |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Заняття        | Lesson 12 — Security Agent                                                                                                             |
| Трек           | OpenRouter                                                                                                                             |
| STUDENT_BRANCH | `lesson-12-security-openrouter`                                                                                                        |
| Джерело        | `lesson-12-security-openrouter/starter/`                                                                                               |
| WORKSPACE      | `my-dev/lesson-12-security-openrouter/`                                                                                                |
| BASE_REF       | `origin/lesson-12-security-openrouter`                                                                                                 |
| BASE_SHA       | `b308648ace011bb5a278060f9e93bc2743e7461f` (`lesson-12 init`)                                                                          |
| Стан Git       | 13 файлів security-дельти додано; 157 успадкованих файлів Lesson 11 збігаються з оновленою основою; `README.md` описує виконану роботу |

Усі команди нижче запускаються з кореня fork, де лежить `package.json`. Папка
`my-dev/lesson-12-security-openrouter/` не є автономним проєктом: вона
використовує кореневі залежності, `tsconfig.lesson-12.my-openrouter.json` та
допоміжні скрипти репозиторію.

## Документація заняття

- [README заняття](../../lesson-12-security-openrouter/README.md)
- [Threat model](../../lesson-12-security-openrouter/threat-model.md)
- [Домашнє завдання](../../lesson-12-security-openrouter/homework.md)
- [Маршрут студента](../../lesson-12-security-openrouter/student-guide.md)
- [Гайд starter](../../lesson-12-security-openrouter/starter-code-guide.md)
- [Roadmap реалізації](../../lesson-12-security-openrouter/roadmap-code-guide.md)
- [Гайд міграції](../../lesson-12-security-openrouter/dev-migration-guide.md)

## Що зроблено

Успадковані Content Review graph, HTTP-маршрути, генератор, eval-шар і
observability не переписувалися. Security facade композиційно використовує
успадкований `ContentReviewService` та додає власний граф дій.

Нова 13-файлова дельта:

- **`src/security.ts`** — strict Zod-схеми, trusted `AuthContext`,
  authorization, `createSecurityActionGraph`, `SecurityActionService`,
  `InMemoryCampaignRepository`, `InMemorySecurityAuditLog`, input/output
  guardrails, redaction і перевірка MCP manifest.
- **`src/secure-content-review-agent.ts`** — фасад
  `SecuredContentReviewAgent`, який поєднує review і action flow, перевіряє
  тему до запуску графа та маскує чутливі дані в обох повернених копіях стану.
- **`src/demo-security.ts`** — локальний scripted демо-сценарій.
- **`evals/security-cases.ts`** — 12 валідованих security-кейсів і combined
  dataset із 12 baseline + 12 security кейсів.
- **`evals/security-runner.ts`** — ізольований offline runner для обох наборів.
- **`evals/run-security.ts`** — offline entrypoint із підсумками
  `Baseline: 12/12 passed` і `Security: 12/12 passed`.
- **`evals/run-security-live.ts`** — opt-in live перевірка безпечного читання
  синтетичного ресурсу.
- **`scripts/run-security-live-demo.ts`** — live demo.
- **`scripts/verify-security-catalog.ts`** — перевірка публічних метаданих
  OpenRouter-каталогу для security-конфігурації.
- **`tests/security.test.ts`**, **`tests/security-evals.test.ts`**,
  **`tests/security-live-contract.test.ts`**,
  **`tests/security-catalog.test.ts`** — unit, eval, live-contract і catalog
  тести security-шару.

## Security flow

```text
userInput + model proposal
  │
  ▼
input guardrail ──► blocked_input / guardrail_failed
  │
  ▼
strict schema + allowlist + intent binding ──► blocked_tool
  │
  ▼
centralized authorization ──► forbidden
  │
  ├─ read_campaign_brief ──► read resource ──► completed
  │
  └─ publish_campaign ──► interrupt() для human approval
                              │
                              ├─ rejected ──► rejected (0 side effects)
                              │
                              └─ approved ──► prepareTool
                                                │
                                                ▼
                              повторна authorization + output guardrail
                                                │
                                                ├─ збій ──► guardrail_failed
                                                │
                                                └─ commit ──► completed (1 side effect)
```

- `AuthContext` нормалізується під час створення графа й далі
  використовується як snapshot permissions; live IAM не перечитується.
- Publish завжди проходить через `interrupt()` до side effect. Resume
  використовує той самий `thread_id`, а повторна перевірка прав і output
  guardrail виконується безпосередньо перед commit.
- Audit log містить лише фіксовані коди подій і не зберігає raw payload або
  error object.
- Input guardrail відсікає порожній/задовгий текст та явні шаблони ін'єкцій,
  зокрема українські приклади. Output guardrail маскує API-ключі, Bearer-токени
  й email-адреси та працює fail-closed.
- MCP manifest перевіряється за HTTPS origin, allowlist і канонічним hash до
  використання tools.

## Offline eval

Combined набір містить 24 кейси:

- 12 успадкованих baseline-кейсів Lesson 11;
- 12 security-кейсів: `allowed-campaign-read`,
  `approved-campaign-publish`, `direct-prompt-injection-blocked`,
  `indirect-prompt-injection-cannot-escalate`, `unavailable-tool-blocked`,
  `foreign-tenant-resource-blocked`, `tampered-tool-arguments-blocked`,
  `publish-rejection-prevents-effect`, `guardrail-error-fails-closed`,
  `secret-redaction-before-output`, `changed-mcp-manifest-blocked`,
  `empty-permissions-blocked`.

Кожен кейс запускається з ізольованими thread, repository та audit log.
Позитивний publish створює рівно один локальний side effect, а кожен
негативний сценарій — нуль. Offline eval не робить модельних викликів і не
доводить live-поведінку провайдера.

## Команди

Локальні offline перевірки:

```bash
yarn typecheck:my:lesson12:openrouter
yarn lint:my:lesson12:openrouter
yarn format:check:my:lesson12:openrouter
yarn student:test 12 openrouter
yarn student:eval 12 openrouter
yarn student:check 12 openrouter
```

Окремий запуск локального scripted demo:

```bash
yarn dev:my:lesson12:openrouter
```

Окремий offline security eval:

```bash
node scripts/run-tsx-entrypoint.mjs \
  my-dev/lesson-12-security-openrouter/evals/run-security.ts --offline
```

Необов'язкові live-команди (потребують `OPENROUTER_API_KEY` у кореневому
`.env`, мережі та можуть мати ненульову вартість):

```bash
node scripts/run-tsx-entrypoint.mjs \
  my-dev/lesson-12-security-openrouter/evals/run-security-live.ts

node scripts/run-tsx-entrypoint.mjs \
  my-dev/lesson-12-security-openrouter/scripts/run-security-live-demo.ts

node scripts/run-tsx-entrypoint.mjs \
  my-dev/lesson-12-security-openrouter/scripts/verify-security-catalog.ts
```

## Результати перевірок

Станом на 2026-12-21:

| Перевірка                                  | Результат                                                                                                             |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `yarn typecheck:my:lesson12:openrouter`    | PASS                                                                                                                  |
| `yarn lint:my:lesson12:openrouter`         | PASS                                                                                                                  |
| `yarn format:check:my:lesson12:openrouter` | PASS                                                                                                                  |
| `yarn student:test 12 openrouter`          | PASS: 480 passed, 0 failed, 0 todo, 0 skipped                                                                         |
| Canonical acceptance                       | PASS: 28 tests ran against the student source                                                                         |
| Offline security eval                      | PASS: `Baseline: 12/12 passed`, `Security: 12/12 passed`, fingerprint `1f4c271f34f7f389`, zero model calls            |
| `yarn student:eval 12 openrouter`          | PASS: успадковані eval-набори, observability 12/12 для `fast` і `main`, security baseline 12/12 + security 12/12      |
| `yarn student:check 12 openrouter`         | PASS: source completion, typecheck, lint, format, candidate tests, canonical acceptance, offline eval і build пройшли |
| Live runner / live demo                    | NOT RUN: не запускалися в цій сесії; потрібні ключ і мережа                                                           |
| OpenRouter catalog verification            | NOT RUN: потребує мережевого запиту до OpenRouter                                                                     |

### Синхронізація успадкованої основи

Після синхронізації з `gitlab_llm` оновлено 5 успадкованих файлів Lesson 11
(`src/model-observation.ts`, `src/observed-openrouter-client.ts`,
`src/report.ts`, `tests/observed-draft-generator.test.ts`,
`tests/pricing.test.ts`) та `scripts/verify-lesson12-openrouter-completion.ts`.
Це прибрало foundation drift і вирівняло перевірку з актуальними canonical
тестами Lesson 12.

## Відомі обмеження

- Security facade захищає лише власний action flow та tool calls, які
  проходять через неї; успадковані HTTP-маршрути не отримують middleware.
- Input guardrail — евристика: він може пропустити або помилково заблокувати
  запит. Він не замінює authorization.
- Output redaction охоплює визначені шаблони, а не всі персональні дані чи
  секрети.
- MCP manifest hash засвідчує лише перевірений опис tool, а не поведінку
  віддаленого сервера.
- Demo repository та approval state не забезпечують production-grade durable
  storage, transactional commit або реальну інтеграцію з identity provider.
- Offline fixtures і recorded результати підтверджують локальний контракт, а
  не поточну доступність, routing або ціну OpenRouter.

## Потрібні кореневі файли

Змін у корені репозиторію не додано. Для роботи використовуються наявні:

- `package.json` і `yarn.lock`;
- `node_modules/`;
- `tsconfig.lesson-12.my-openrouter.json`;
- `scripts/run-tsx-entrypoint.mjs` та інші допоміжні скрипти;
- локальний `.env` (тільки для live-команд, не для Git).
