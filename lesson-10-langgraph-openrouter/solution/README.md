# Lesson 10 OpenRouter – solution

## Мета, цінність та опис проєкту

### 🎯 Мета проєкту

Побудувати типізований Content Review workflow на LangGraph: створення чернетки, перевірка правила, рішення людини та відновлення того самого процесу.

### 💎 Практична цінність застосунку

Перед публікацією текст проходить явні правила. Якщо перевірка просить рішення, граф зберігає checkpoint і продовжує роботу за тим самим `thread_id`, не починаючи її спочатку.

### ⚙️ Що робить застосунок

`StateGraph` керує генератором, перевіряльником і кроком рішення людини. HTTP API повертає `approval_required`, коли потрібне рішення, і відновлює процес після запиту на продовження. Окремий `createAgent` приклад лишається короткою демонстрацією high-level agent loop для порівняння з явною схемою станів.

Checkpoint зберігається в `MemorySaver` в пам’яті поточного Node.js процесу. Він дає resume протягом життя того самого процесу, але не переживає його перезапуск і не координується з іншим процесом.

## Запуск локальних перевірок

З кореня практичного репозиторію виконайте повний локальний набір:

```powershell
yarn check:lesson10:openrouter:solution
```

Команда перевіряє спадковість, інфраструктурні gates, completion, TypeScript build та локальні сценарії без запитів до провайдера. Окремі перевірки запускаються так:

```powershell
yarn test:lesson10:openrouter:solution
yarn eval:lesson10:openrouter:solution
yarn build:lesson10:openrouter:solution
```

Графовий HTTP smoke використовує синтетичний генератор і завершує тимчасовий server після перевірки:

```powershell
yarn smoke:lesson10:openrouter:graph
```

## HTTP server з OpenRouter

Для live-запиту створіть кореневий `.env` на основі `.env.example` і додайте `OPENROUTER_API_KEY`. Не додавайте секрет до `dev/` чи Git. Запустіть server:

```powershell
yarn dev:lesson10:openrouter:solution
```

Server слухає `http://localhost:3000`. В іншому вікні PowerShell надішліть тему:

```powershell
curl.exe -X POST http://localhost:3000/api/workflows/content-review -H "Content-Type: application/json" -d '{"topic":"Нова колекція одягу","maxAttempts":2,"threadId":"content-review-1"}'
```

Якщо відповідь містить HTTP `202` і `status: "approval_required"`, продовжте той самий процес:

```powershell
curl.exe -X POST http://localhost:3000/api/workflows/content-review/content-review-1/decision -H "Content-Type: application/json" -d '{"shouldRetry":true}'
```

Після схвалення очікуйте HTTP `200`, `status: "completed"` і `state.outcome: "approved"`. Це live-запит до OpenRouter; тема передається провайдеру. Зупиніть server через `Ctrl+C`.

Генератор нового Content Review графа використовує успадкований `OPENROUTER_MODEL` і Responses client без додаткової моделі чи резервного списку. Попередні маршрути можуть використовувати `OPENROUTER_MODEL_FAST` та `OPENROUTER_MODEL_MAIN`; ці налаштування залишаються без змін. Для повного пояснення дельти й коду перейдіть до [кореневого README](../README.md), [домашнього завдання](../homework.md) та [roadmap](../roadmap-code-guide.md).

## Відновлення рішення для звіту Agents SDK

Цей протокол стосується лише `POST /api/agents/report/:runId/decision` збереженого approval `publish_report`. Він не змінює окремий PostgreSQL-процес погодження запису каталогу в Lessons 13–15. Після HTTP `202` очікуване рішення залишається пов’язаним із тим самим `runId` до завершення run. Якщо runner завершується помилкою до першого запису, API повертає HTTP `502` з кодом `AGENTS_SDK_ERROR`; повторіть `POST /api/agents/report/<той самий runId>/decision` з тим самим значенням, наприклад `{ "approved": true }` – не створюйте новий run і не змінюйте рішення. Перше прийняте рішення фіксує вибір: протилежне рішення або паралельний запит, поки перше ще виконується, повертає HTTP `409` з кодом `APPROVAL_CONFLICT`. Після успішного завершення старий `runId` вже використаний і повертає HTTP `404`.

Якщо виклик збереження звіту завершився помилкою, API повертає HTTP `409` з кодом `APPROVAL_INDETERMINATE`, бо невідомо, чи запис відбувся. Цей стан зберігає `runId`, але блокує будь-який наступний запис; навіть протилежне значення `approved` повертає `APPROVAL_INDETERMINATE`. Звірте `reportId` і наявний результат вручну, перш ніж вирішувати, що робити далі. Не надсилайте автоматично ще один запит запису. Якщо звіт уже збережено, а пізніший крок runner упав, повтор того самого рішення не виконує `save` вдруге. Зберігання сесій, очікуваних рішень і публікацій лишається в межах процесу; це не гарантія постійного сховища чи exactly-once виконання.
