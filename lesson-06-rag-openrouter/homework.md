# Домашнє завдання – RAG через OpenRouter

Канонічні навчальні вимоги наведено в матеріалах курсу [`06. RAG (Retrieval Augmented Generation)/06 Домашнє завдання.md`](https://gitlab.com/AndreyFomenko/ai-agents-for-developers/-/blob/master/06.%20RAG%20%28Retrieval%20Augmented%20Generation%29/06%20%D0%94%D0%BE%D0%BC%D0%B0%D1%88%D0%BD%D1%94%20%D0%B7%D0%B0%D0%B2%D0%B4%D0%B0%D0%BD%D0%BD%D1%8F.md). Цей файл описує точне практичне виконання для OpenRouter.

## Мета

Додати пошук за готовим індексом до успадкованого Lesson 05 застосунку, а потім передавати знайдений контекст наявному Conversation Manager. Код має відмовляти до генерації, коли джерела не знайдено, та перевіряти повний текст кожного цитованого блоку.

## Обов’язковий результат

1. **Фізично успадкована основа.** `my-dev/lesson-06-rag-openrouter/` починається з версійованої 66-файлової Lesson 05 OpenRouter solution поверхні. Її відносні шляхи та байти звірено до першої зміни; копіювання `solution/` Lesson 06 не використовується.
2. **Готовий індекс.** `data/prepared-index.ts` скопійовано окремою дією з `lesson-06-rag-openrouter/data/prepared-index.ts` до власної папки. Ingestion та побудова document embeddings не реалізуються.
3. **Retrieval.** Реалізовано query encoder contract, сумісність model і dimensions, `cosineSimilarity`, фільтрацію за `SIMILARITY_THRESHOLD = 0.65`, сортування за спаданням score та обмеження `TOP_K = 3`.
4. **Відмова до генерації.** За відсутності релевантних чанків результат має `status="refused"`, `reason="no_relevant_context"`, точний `REFUSAL_MESSAGE`, порожні citations і `modelCallCount=0`. У цій гілці Conversation Manager не викликається, тож session/conversation state не змінюється.
5. **Grounded turn.** Для знайдених чанків формується `RETRIEVED_CONTEXT_JSON` з дозволеними labels і `QUESTION_JSON`. Повідомлення передається наявному Conversation Manager; user-fact tool та автоматичне додавання довготривалих facts вимкнені для цього запиту.
6. **Citation labels і refusal від моделі.** Відповідь із невідомою citation label або без citation відхиляється через `CitationValidationError`; `[C1] [D4]` має бути відхилена до HTTP-відповіді й локального запису історії, а тести підтверджують, що `create` і `save` не викликаються. Буквальна `[Примітка]` допускається лише як leading annotation перед повним цитованим блоком. Точний `REFUSAL_MESSAGE` від моделі є окремим `insufficient_context` результатом і зберігає фактичний `modelCallCount`.
7. **Grounding тексту.** Кожен прийнятий блок відтворює повний текст власного цитованого chunk, з нормалізацією пробілів і кінцевої пунктуації. Label лише пов’язує блок із retrieved chunk, але не доводить твердження. Тест із джерелом `18:30` приймає `18:30 [C1]` та відхиляє `21:00 [C1]` до HTTP-відповіді й локального запису історії; перевірки також підтверджують, що `create` і `save` не викликаються. Відхиляються також вигаданий факт, цитування чужого chunk, uncited tail і порожня citation. Навчальний індекс є джерелом істини саме для цього порівняння.
8. **Маршрут і runtime.** `POST /api/agent/rag` використовує строгий request schema та підключений RAG assistant. Наявні Conversation Manager, конфігурація OpenRouter, routes і Lesson 05 поведінка зберігаються.
9. **Перевірки.** Активні unit/HTTP tests перевіряють retrieval, refusal, grounded turn, citation та grounding guards, input validation і runtime wiring: `200` для валідного запиту, `400` для невалідного тіла без виклику assistant, `503` без runtime та `502` без приватного тексту внутрішньої помилки або непідтвердженого grounded output. Retrieval tests перевіряють threshold, спадне сортування та `TOP_K`, а несумісність embedding model і dimensions відхиляється до обчислення схожості. Усі п’ять RAG eval cases проходять через assistant і підтверджують відмову до generation.

## Як виконувати

Працюйте лише у власній `my-dev/lesson-06-rag-openrouter/`. Прочитайте [опис starter](./starter-code-guide.md), одноразово виконайте `yarn student:init 06 openrouter`, а потім виконуйте кожен крок [roadmap](./roadmap-code-guide.md) по порядку. Гайд називає точний файл або дію для кожного кроку; не замінюйте роботу копіюванням готового рішення.

## Definition of Done

З кореня практичного репозиторію, де розміщений `package.json`, виконайте:

```powershell
yarn verify:my:lesson06:openrouter
yarn check:my:lesson06:openrouter
```

Робота завершена, коли обидві команди успішні, нові тести активні, а RAG eval повідомляє `Result: 5/5`. Перевірте у виводі кількості active, failed, todo та skipped tests. Live provider-запит не є обов’язковим.

## Межі

Threshold і top-k калібровано для наданого навчального індексу. Не переносіть цей поріг на інші embedding models або домени. Не додавайте ingestion, нову vector database, reranking чи вимоги production-рівня. Опційний live запит до OpenRouter потребує `OPENROUTER_API_KEY`; він не замінює offline acceptance.

## Фінальна студентська перевірка

Після реалізації в `my-dev/` виконайте `yarn student:check 06 openrouter`: команда перевіряє код кандидата, тести, offline eval, typecheck, lint і форматування в ізольованому workspace.
