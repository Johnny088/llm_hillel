# Огляд starter-коду Lesson 12

## Мета, цінність та опис проєкту

### 🎯 Мета проєкту

Зберегти робочий 157-файловий фундамент Lesson 11 і навчитися додавати ізольований security layer як 13-файлову дельту. Завершений результат має посилити межу виконання tools без копіювання успадкованого workflow.

### 💎 Практична цінність застосунку

Tool call перетворює текст моделі на дію з наслідком. Навіть валідний JSON не засвідчує право на дію. Через це runtime schema, actor permission і ресурс звіряються окремо, а небезпечний commit має власну точку контролю.

### ⚙️ Що робить застосунок

Успадкований Content Review graph генерує та оцінює draft; Lesson 12 додає policy та граф дій для читання brief і publish. Канонічний starter навмисно залишає ці 13 файлів порожніми як навчальну дельту. Еталонне рішення демонструє завершений код.

## Фундамент і дельта

Канонічні `starter/` і `solution/` успадковують завершену основу `lesson-11-evals-observability-openrouter/solution/`. Власна робота виконується в `my-dev/lesson-12-security-openrouter/`; нова security delta описана в [`roadmap-code-guide.md`](roadmap-code-guide.md). Шляхи в roadmap відносні до кореня цієї копії.

Готовий Content Review `StateGraph`, generator, evaluator, dataset, model config і telemetry залишаються в своїх успадкованих модулях. Security facade композиційно викликає workflow і не створює його копію.

Успадкована тестова основа зберігає regression case активного скасування
Report Workflow; деталі залишаються в [unit-тесті Lesson 08](../lesson-08-multi-agent-workflow-openrouter/solution/tests/report-workflow.test.ts).

## Групи файлів

- `src/security.ts` містить strict schemas, trusted scope, authorization, graph nodes, approval, guardrails, repository, audit log і MCP manifest checks.
- `src/secure-content-review-agent.ts` поєднує успадкований Content Review і security action service.
- `src/demo-security.ts` показує локальний scripted сценарій.
- `scripts/` містить локальне демо та окрему live catalog check.
- `evals/` ізолює cases, запускає combined suites і має чіткий offline/live поділ.
- `tests/` перевіряє policy, graph, eval і live contract без зміни успадкованих тестів.

Повний код потрібних файлів і порядок його пояснення наведені в [`roadmap-code-guide.md`](roadmap-code-guide.md). Якщо локальна назва в джерелі зміниться, орієнтиром залишається список дельти та шлях у `my-dev/lesson-12-security-openrouter/`.

## Поняття, які варто пояснити

`UntrustedActionRequest` містить текст і proposal моделі. `TrustedActionScope` походить від application. Strict schema перевіряє форму; authorization перевіряє право. Approval є паузою до ефекту, а не доказом права. Output redaction і повторна authorization стоять перед commit. Audit codes придатні для спостереження, бо не зберігають payload.

`store:false`, нуль retries і inherited MAIN model config належать provider boundary. Ці параметри не замінюють application authorization. Локальні тести використовують offline dependencies і не доводять поточну доступність OpenRouter.

Успадкований Report Workflow переводить локальні `[n]` кожного research brief в номери спільного списку джерел за URL після обрізання пробілів. Повторні URL зберігають один глобальний номер, а невалідний локальний індекс відхиляється до Writer. Форма `[n](url)` зберігає URL-посилання під час перенумерації. Ті самі нормалізовані briefs передаються Reviewer і на кожну revision; регресійний контракт покриває [тест Lesson 08](../lesson-08-multi-agent-workflow-openrouter/solution/tests/report-workflow.test.ts).

## Контракт міток цитування успадкованого Agent Loop

Завершений Agent Loop створює стан міток для кожного `AgentLoop.run()`. Відмінна пара «джерело й фрагмент» отримує наступну мітку (`[C1]`, `[C2]` тощо), а повтор тієї самої пари зберігає її мітку в межах запуску. Кожний новий або паралельний запуск починає власну нумерацію з `[C1]`. Ці мітки потрібно відрізняти від числових посилань `[n]` спільного списку в `ReportWorkflow`.

Регресійна перевірка має охопити різні фрагменти в кількох пошуках, сталу мітку для повторної пари та ізольовану нумерацію паралельних запитів. Для Lesson 07 перевірте цей контракт після реалізації нового циклу в starter; в наступних заняттях збережіть готову основу.
