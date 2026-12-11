# Lesson 09 OpenRouter – OpenAI Agents SDK

Практика додає керування агентами OpenAI Agents SDK до завершеного процесу створення звітів Lesson08. Готова основа залишається робочою, а нова частина передає запит спеціалісту, зберігає контекст сесії, перевіряє вхідні дані та чекає на підтвердження перед записом звіту.

## Як перевірити готовий результат

Команди запускаються з кореня репозиторію, де розташований `package.json`. Локальна перевірка запуску не потребує ключа API й проходить HTTP-сценарій передавання запиту іншому агенту, підготовки звіту, підтвердження, відновлення та наступного запиту в тій самій сесії:

```powershell
yarn install --immutable
yarn smoke:lesson09:openrouter:sdk
```

Успіх позначений рядком `PASS handoff -> tool -> approval (202) -> resume (200) -> session follow-up (200)`. Це локальна перевірка з детермінованою моделлю, не live-запит до OpenRouter.

## Що надсилається й повертається

Маршрут `POST /api/agents/report` приймає JSON із темою та `sessionId`:

```json
{
  "message": "Створити звіт про використання AI-агентів",
  "sessionId": "demo-session"
}
```

Підготовлений звіт зупиняється перед записом і повертає HTTP `202` зі статусом `approval_required` та `runId`:

```json
{
  "status": "approval_required",
  "runId": "<змінний ідентифікатор>",
  "sessionId": "demo-session",
  "approval": { "toolName": "publish_report", "topic": "Створити звіт про використання AI-агентів" }
}
```

Після рішення на `POST /api/agents/report/:runId/decision` сервер відновлює той самий run. Схвалення дає HTTP `200` і `published: true`; відмова завершує run без запису.

Для окремого live HTTP запуску введіть `yarn dev:lesson09:openrouter:solution` з кореня репозиторію. Сервер працює на `http://localhost:3000` до `Ctrl+C`; запити надсилаються з другого вікна термінала. API не має графічного інтерфейсу.

Якщо попередній Reviewer повернув `revise` після всіх дозволених спроб, процес завершується зі статусом `limit_reached`. Такий звіт не переходить до підтвердження чи публікації.

## Успадкована основа й нова дельта

Еталонний Lesson09 starter успадковує завершену OpenRouter solution Lesson08. Усі успадковані маршрути й процес створення звітів уже працюють. Студентська копія в `my-dev/lesson-09-openai-agents-sdk-openrouter/` створюється з цього starter; до неї додається лише шар Agents SDK.

Нова частина додає агентів та інструменти SDK, кероване передавання запиту, перевірку вхідних даних, `MemorySession`, підтвердження з відновленням і безпечний запис перебігу роботи. Ролі Researcher, Writer і Reviewer, цитування та попередній процес не копіюються й не переписуються. Усі ролі використовують успадковану модель `OPENROUTER_MODEL`; резервні моделі не додаються.

Спільний `Runner` налаштований з `traceIncludeSensitiveData: false`: це виключає LLM і function-tool payloads із відповідних SDK trace spans. Параметр не керує application logs або custom spans, тому не записуйте секрети в журнали застосунку.

## Маршрут роботи

1. Прочитайте [маршрут студента](./student-guide.md) і [домашнє завдання](./homework.md).
2. Звірте успадковану основу та межу нової роботи в [гайді starter](./starter-code-guide.md).
3. Одноразово створіть кандидатну копію командою `yarn student:init 09 openrouter`, якщо вона ще не існує.
4. Виконуйте [roadmap](./roadmap-code-guide.md) лише в `my-dev/lesson-09-openai-agents-sdk-openrouter/`; кожен новий файл створюйте з повного коду нижче, а три файли інтеграції змінюйте лише в зазначених місцях.
5. Викладач може відтворити ці кроки в окремій тимчасовій копії репозиторію за [гайдом для викладача](./dev-migration-guide.md).
6. Після роботи запустіть `yarn student:test 09 openrouter`, `yarn student:eval 09 openrouter` і `yarn student:check 09 openrouter`. Вони перевіряють кандидатну копію; канонічні команди нижче стосуються `solution/`. Звірте кількість пройдених, невдалих, очікуваних та пропущених перевірок.

## Перевірка

```powershell
yarn verify:lesson09:openrouter:scaffolding
yarn verify:lesson09:openrouter:continuity
yarn test:lesson09:openrouter:solution
yarn eval:lesson09:openrouter:solution
yarn smoke:lesson09:openrouter:sdk
yarn check:lesson09:openrouter:solution
```

До початку `my-dev/lesson-09-openai-agents-sdk-openrouter/` має містити успадковану основу Lesson08. Записане оцінювання й локальна перевірка запуску не звертаються до OpenRouter і не доводять, що сервіс доступний зараз.

## Документи практики

- [Маршрут студента](./student-guide.md)
- [Що містить starter](./starter-code-guide.md)
- [Покроковий roadmap](./roadmap-code-guide.md)
- [Підготовка teacher fixture](./dev-migration-guide.md)
- [Starter README](./starter/README.md)
- [Solution README](./solution/README.md)
- [Домашнє завдання](./homework.md)

## Відновлення рішення для звіту Agents SDK

Цей протокол стосується лише `POST /api/agents/report/:runId/decision` збереженого approval `publish_report`. Він не змінює окремий PostgreSQL-процес погодження запису каталогу в Lessons 13–15. Після HTTP `202` очікуване рішення залишається пов’язаним із тим самим `runId` до завершення run. Якщо runner завершується помилкою до першого запису, API повертає HTTP `502` з кодом `AGENTS_SDK_ERROR`; повторіть `POST /api/agents/report/<той самий runId>/decision` з тим самим значенням, наприклад `{ "approved": true }` – не створюйте новий run і не змінюйте рішення. Перше прийняте рішення фіксує вибір: протилежне рішення або паралельний запит, поки перше ще виконується, повертає HTTP `409` з кодом `APPROVAL_CONFLICT`. Після успішного завершення старий `runId` вже використаний і повертає HTTP `404`.

Якщо виклик збереження звіту завершився помилкою, API повертає HTTP `409` з кодом `APPROVAL_INDETERMINATE`, бо невідомо, чи запис відбувся. Цей стан зберігає `runId`, але блокує будь-який наступний запис; навіть протилежне значення `approved` повертає `APPROVAL_INDETERMINATE`. Звірте `reportId` і наявний результат вручну, перш ніж вирішувати, що робити далі. Не надсилайте автоматично ще один запит запису. Якщо звіт уже збережено, а пізніший крок runner упав, повтор того самого рішення не виконує `save` вдруге. Зберігання сесій, очікуваних рішень і публікацій лишається в межах процесу; це не гарантія постійного сховища чи exactly-once виконання.
