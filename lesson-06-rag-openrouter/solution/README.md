# Lesson 06 OpenRouter – solution

Рішення додає RAG до фізичної Lesson 05 OpenRouter основи. `POST /api/agent/rag` знаходить до трьох релевантних фрагментів підготовленого індексу та продовжує відповідь через локальний Conversation Manager. За порожнього результату код повертає відмову до виклику моделі.

## Офлайн-перевірка

Усі команди запускаються з кореня репозиторію, де розташований `package.json`. Для RAG eval не потрібні `.env` і доступ до OpenRouter:

```powershell
yarn test:lesson06:openrouter:solution
yarn eval:lesson06:openrouter:solution
yarn build:lesson06:openrouter:solution
```

Очікуйте активні unit-тести без todo/skipped, результат RAG eval `Result: 5/5` і успішний TypeScript build. Перевірте test output, а не лише exit code. Ці результати є offline/local доказом.

## Як працює RAG маршрут

Строга schema приймає `session` із `sessionId` або `conversation` з необов’язковим `conversationId`. Retriever отримує query vector від наданого `PreparedIndexQueryEmbedder`, перевіряє відповідність embedding model і dimensions, обчислює cosine similarity, фільтрує за `SIMILARITY_THRESHOLD = 0.65` та бере не більше `TOP_K = 3` результатів.

Якщо жоден чанк не пройшов threshold, повертається `status="refused"`, `reason="no_relevant_context"`, порожні citations і `modelCallCount=0`. Цей шлях не викликає Conversation Manager і не змінює стан розмови.

За наявності джерел повідомлення містить JSON блоки `RETRIEVED_CONTEXT_JSON` і `QUESTION_JSON`. Для цього grounded turn вимкнені user-fact tool та автоматичне додавання long-term facts. Кожен прийнятий блок має відтворювати повний текст власного cited chunk, крім пробілів і кінцевої пунктуації. Citation label лише вказує на chunk, а не доводить його зміст: контроль `21:00 [C1]` відхиляється, коли джерело каже `18:30`. Невідома label, порожня citation, вигаданий текст, чужий chunk і uncited tail відхиляються до HTTP-відповіді та локального запису history; тести підтверджують, що `create` і `save` не викликаються. Точний refusal текст моделі стає окремим `insufficient_context` результатом зі збереженим фактичним `modelCallCount`.

## Перевірити локальний HTTP API

Цей сценарій виконує справжній Chat Completions запит і потребує `OPENROUTER_API_KEY` у кореневому `.env`:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
yarn dev:lesson06:openrouter:solution
```

Сервер працює до `Ctrl+C`; запит надсилається з другого вікна на `http://localhost:3000/api/agent/rag`. Це лише HTTP API без графічного інтерфейсу. Використовуйте synthetic input і перевіряйте `status`, citations та retrieval metadata. Запит може витрачати баланс OpenRouter.

## Успадкована основа

Solution зберігає 66-файлову Lesson 05 OpenRouter solution поверхню локально, не імпортує попередній урок. RAG runtime створює Retriever та `RagAssistant` і передає їх наявному Conversation Manager. Підготовлений `data/prepared-index.ts` локальний для цього solution; student candidate створює власну копію цього файла з `lesson-06-rag-openrouter/data/prepared-index.ts`.

Успадкований eval runner залишається доступним разом із новим RAG режимом. RAG є режимом за замовчуванням; `--mode=memory`, `--mode=mcp`, `--mode=extraction` і `--mode=all` зберігають попередні функції.

## Межі доказу

Підготовлений індекс і query encoder є навчальними. Поріг `0.65` підібрано для цього набору й не є універсальним. Recorded eval, unit tests і build не перевіряють актуальну доступність або поведінку провайдера. Окремий live eval запускається лише явно:

```powershell
yarn eval:lesson06:openrouter:solution:live
```

Він потребує власного OpenRouter ключа та може витрачати баланс; результат позначайте окремо від offline acceptance.
