# Lesson 09 OpenRouter – готовий solution

Цей solution додає рівень керування агентами OpenAI Agents SDK до успадкованої основи Lesson08 OpenRouter. Попередній процес створення звітів і маршрути лишаються доступними; нова частина додає окрему службу агентів і зміни в `app.ts`, `runtime.ts` та `server.ts`.

## Найпростіша перевірка

Команди запускаються з кореня практичного репозиторію. Локальна перевірка запуску не потребує ключа API чи мережі. Запустіть `yarn smoke:lesson09:openrouter:sdk`. Успішний результат – `PASS handoff -> tool -> approval (202) -> resume (200) -> session follow-up (200)`.

## Реалізовано

- `report_router` і `report_specialist` з контрольованим handoff;
- `prepare_report`, що викликає успадкований Report Workflow;
- `publish_report` із `needsApproval: true` і безпечним approval summary;
- resume того самого `RunState` після approve або reject;
- `MemorySession` в пам'яті процесу для кроків однієї сесії;
- послідовний input guardrail до першого model call;
- спільний `Runner` із `traceIncludeSensitiveData: false`;
- Responses adapter поверх успадкованого OpenRouter client і єдиної конфігурації `OPENROUTER_MODEL` для всіх ролей;
- відтворювані локальні оцінювання, тести та перевірку HTTP запуску.

`traceIncludeSensitiveData: false` виключає LLM і function-tool payloads із відповідних SDK trace spans, але не керує application logs або custom spans. Не записуйте секрети в ці журнали.

Fallback models і окремі main/fast ролі для цього SDK шару не задаються. Неуспішний Reviewer loop повертає `limit_reached`; така чернетка не переходить до approval чи публікації.

## Запуск live-сервера

Для реального запиту потрібен кореневий `./.env` із `OPENROUTER_API_KEY`. Використовується успадкована конфігурація `OPENROUTER_MODEL`. Запустіть `yarn dev:lesson09:openrouter:solution`.

Сервер надає HTTP API без графічного інтерфейсу й працює до `Ctrl+C`. Його адресу та HTTP приклади наведено в кореневому [README](../README.md). Реальні запити можуть витрачати кошти провайдера.

## Локальні перевірки

Запустіть `yarn test:lesson09:openrouter:solution`, `yarn eval:lesson09:openrouter:solution`, `yarn smoke:lesson09:openrouter:sdk`, `yarn build:lesson09:openrouter:solution` і `yarn check:lesson09:openrouter:solution`. Звірте кількість пройдених, невдалих, очікуваних і пропущених пунктів. Ці локальні результати не підтверджують доступність провайдера.

## Межі

Сесії, очікувані підтвердження та опубліковані звіти зберігаються в пам'яті процесу й очищуються після перезапуску сервера. Автентифікація, постійне сховище та промислове керування доступом не входять до цієї практики.

## Відновлення рішення для звіту Agents SDK

Цей протокол стосується лише `POST /api/agents/report/:runId/decision` збереженого approval `publish_report`. Він не змінює окремий PostgreSQL-процес погодження запису каталогу в Lessons 13–15. Після HTTP `202` очікуване рішення залишається пов’язаним із тим самим `runId` до завершення run. Якщо runner завершується помилкою до першого запису, API повертає HTTP `502` з кодом `AGENTS_SDK_ERROR`; повторіть `POST /api/agents/report/<той самий runId>/decision` з тим самим значенням, наприклад `{ "approved": true }` – не створюйте новий run і не змінюйте рішення. Перше прийняте рішення фіксує вибір: протилежне рішення або паралельний запит, поки перше ще виконується, повертає HTTP `409` з кодом `APPROVAL_CONFLICT`. Після успішного завершення старий `runId` вже використаний і повертає HTTP `404`.

Якщо виклик збереження звіту завершився помилкою, API повертає HTTP `409` з кодом `APPROVAL_INDETERMINATE`, бо невідомо, чи запис відбувся. Цей стан зберігає `runId`, але блокує будь-який наступний запис; навіть протилежне значення `approved` повертає `APPROVAL_INDETERMINATE`. Звірте `reportId` і наявний результат вручну, перш ніж вирішувати, що робити далі. Не надсилайте автоматично ще один запит запису. Якщо звіт уже збережено, а пізніший крок runner упав, повтор того самого рішення не виконує `save` вдруге. Зберігання сесій, очікуваних рішень і публікацій лишається в межах процесу; це не гарантія постійного сховища чи exactly-once виконання.
