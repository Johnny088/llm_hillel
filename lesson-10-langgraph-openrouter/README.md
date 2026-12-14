# Lesson 10 OpenRouter – LangGraph

## Швидка перевірка готового результату

Команди запускаються з кореня практичного репозиторію, де розташований `package.json`.

```powershell
yarn smoke:lesson10:openrouter:graph
```

Команда автоматично запускає тимчасовий HTTP server, надсилає тестову тему, перевіряє невалідний запит, початок workflow та його продовження після рішення. Критерій успіху – повідомлення `PASS start (202 approval_required) -> decision resume (200 completed/approved)`. Тимчасовий server завершується після перевірки, API key і мережевий запит до моделі не потрібні.

Надіслано:

```json
{
  "topic": "Нова колекція одягу",
  "maxAttempts": 2,
  "threadId": "smoke-langgraph-thread"
}
```

Отримано спочатку HTTP `202` зі статусом `approval_required`. Після рішення `{"shouldRetry": true}` server повертає HTTP `200`, статус `completed` і `outcome: "approved"`.

## Що робить застосунок

Content Review – процес перевірки чернетки. Генератор створює текст, reviewer (перевіряльник) визначає, чи виконано правило, а `StateGraph` керує переходами між кроками. Якщо потрібно рішення людини, граф зберігає стан і відновлює ту саму роботу за `thread_id`.

Цей checkpoint зберігає `MemorySaver` в пам’яті поточного Node.js процесу. Resume працює в межах життя цього процесу; після перезапуску він не відновлюється. Міжпроцесне або постійне сховище checkpointів в практику не входить.

## Запустити HTTP server з OpenRouter

Спочатку створіть локальний `.env` в корені практичного репозиторію на основі `.env.example` і додайте `OPENROUTER_API_KEY`. Не додавайте ключ до `my-dev/` чи Git. Запустіть server:

```powershell
yarn dev:lesson10:openrouter:solution
```

Server працює на `http://localhost:3000`, утримує вікно термінала до зупинки й не має графічного інтерфейсу. Для запитів відкрийте друге вікно PowerShell. Завершіть server через `Ctrl+C`.

Надіслати тему:

```powershell
curl.exe -X POST http://localhost:3000/api/workflows/content-review `
  -H "Content-Type: application/json" `
  -d '{"topic":"Нова колекція одягу","maxAttempts":2,"threadId":"content-review-1"}'
```

Якщо граф чекає на рішення, відповідь має статус HTTP `202` та `status: "approval_required"`. Продовжити той самий процес:

```powershell
curl.exe -X POST http://localhost:3000/api/workflows/content-review/content-review-1/decision `
  -H "Content-Type: application/json" `
  -d '{"shouldRetry":true}'
```

Після схвалення очікуйте HTTP `200`, `status: "completed"` і `state.outcome: "approved"`. Це live-запит до OpenRouter; текст теми надсилається провайдеру.

## Успадкована основа та нова дельта

Starter фізично успадковує завершену Lesson 09 solution, крім власного кореневого `README.md`. В ньому ще немає Content Review графа та перевірок Lesson 10. Під час виконання додається код графа й перевірок та змінюються три інтеграційні поверхні `src/app.ts`, `src/runtime.ts` та `src/server.ts`.

Новий генератор Content Review використовує успадковане `OPENROUTER_MODEL` та спільний Responses client. Попередні маршрути зберігають власний вибір моделі, зокрема налаштування `OPENROUTER_MODEL_FAST` і `OPENROUTER_MODEL_MAIN`; не змінюйте його. Ця дельта не додає окремих моделей для нового графа чи резервного списку. Offline тести, eval і smoke перевіряють записані сценарії без мережі.

## Маршрут роботи

1. Прочитайте [домашнє завдання](./homework.md) і [маршрут студента](./student-guide.md).
2. Звірте фізично успадковану основу в [гайді starter](./starter-code-guide.md).
3. Якщо кандидатної копії ще немає, одноразово створіть її командою `yarn student:init 10 openrouter`. Не запускайте init повторно для наявної роботи.
4. Створіть нові файли та інтеграційні зміни за [roadmap](./roadmap-code-guide.md) лише в `my-dev/lesson-10-langgraph-openrouter/`.

## Перевірити solution

```powershell
yarn check:lesson10:openrouter:solution
```

Ця команда перевіряє спадковість, форматування, lint, TypeScript, інфраструктурні gates, completion та build solution. Для базового канонічного starter є окрема команда `yarn check:lesson10:openrouter:starter`; вона перевіряє успадковану основу без дельти Lesson 10. `yarn check:lesson10:openrouter` є фінальною перевіркою повного starter і до реалізації очікувано відхиляє його через відсутні файли графа. Solution перевіряється командами `yarn test:lesson10:openrouter:solution`, `yarn eval:lesson10:openrouter:solution` та `yarn build:lesson10:openrouter:solution`; ці офлайн перевірки не звертаються до OpenRouter.

Студентську роботу перевіряйте в `my-dev/lesson-10-langgraph-openrouter/` командами `yarn student:test 10 openrouter`, `yarn student:eval 10 openrouter` і `yarn student:check 10 openrouter`. Канонічні suite нижче перевіряють solution; вони не підтверджують завершеність власної копії. Необов’язкові live сценарії наведені в [solution README](./solution/README.md).

## Відновлення рішення для звіту Agents SDK

Цей протокол стосується лише `POST /api/agents/report/:runId/decision` збереженого approval `publish_report`. Він не змінює окремий PostgreSQL-процес погодження запису каталогу в Lessons 13–15. Після HTTP `202` очікуване рішення залишається пов’язаним із тим самим `runId` до завершення run. Якщо runner завершується помилкою до першого запису, API повертає HTTP `502` з кодом `AGENTS_SDK_ERROR`; повторіть `POST /api/agents/report/<той самий runId>/decision` з тим самим значенням, наприклад `{ "approved": true }` – не створюйте новий run і не змінюйте рішення. Перше прийняте рішення фіксує вибір: протилежне рішення або паралельний запит, поки перше ще виконується, повертає HTTP `409` з кодом `APPROVAL_CONFLICT`. Після успішного завершення старий `runId` вже використаний і повертає HTTP `404`.

Якщо виклик збереження звіту завершився помилкою, API повертає HTTP `409` з кодом `APPROVAL_INDETERMINATE`, бо невідомо, чи запис відбувся. Цей стан зберігає `runId`, але блокує будь-який наступний запис; навіть протилежне значення `approved` повертає `APPROVAL_INDETERMINATE`. Звірте `reportId` і наявний результат вручну, перш ніж вирішувати, що робити далі. Не надсилайте автоматично ще один запит запису. Якщо звіт уже збережено, а пізніший крок runner упав, повтор того самого рішення не виконує `save` вдруге. Зберігання сесій, очікуваних рішень і публікацій лишається в межах процесу; це не гарантія постійного сховища чи exactly-once виконання.
