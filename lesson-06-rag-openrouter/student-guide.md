# Lesson 06 OpenRouter – студентський маршрут

## Мета, цінність і поведінка застосунку

### 🎯 Мета проєкту

Додати retrieval, grounded response із citations та відмову без релевантних джерел. Label указує на chunk, але не доводить твердження: кожен прийнятий блок має відтворювати повний текст власного цитованого chunk, з нормалізацією пробілів і кінцевої пунктуації.

### 💎 Практична цінність застосунку

Ви навчитеся відокремлювати знайдений доказ від згенерованого тексту й не відповідати без потрібного контексту.

### ⚙️ Що робить застосунок

`POST /api/agent/rag` повертає відповідь після пошуку й перевірки label та повного тексту кожного цитованого блоку; без релевантного контексту model call дорівнює нулю.

Працюйте у власній кандидатній копії `my-dev/lesson-06-rag-openrouter/`. Поточний Lesson 06 starter містить підготовлену Lesson 05 основу й README цього заняття. Одноразово виконайте `yarn student:init 06 openrouter`; команда створює копію з canonical starter і відмовляється перезаписувати destination.

## Послідовність

1. Збережіть наявну роботу. Прочитайте [homework](./homework.md) і [starter guide](./starter-code-guide.md).
2. Одноразово створіть candidate командою `yarn student:init 06 openrouter`. Звірте його з canonical starter до змін, не перезаписуючи наявну папку.
3. Запустіть yarn verify:lesson06:openrouter:scaffolding.
4. Виконуйте [roadmap](./roadmap-code-guide.md): додайте наданий індекс, schema, retrieval, grounded assistant, route/runtime, тести й п’ять RAG eval cases.
5. Оновіть candidate README за останнім кроком roadmap; teacher replay проводьте тільки в disposable fixture.
6. Запустіть `yarn test:my:lesson06:openrouter`, `yarn eval:my:lesson06:openrouter` і `yarn check:my:lesson06:openrouter`.

## Що підтверджує завершення

Позитивний retrieval повертає цитовані повні блоки, текст яких збігається з відповідним chunk, крім пробілів і кінцевої пунктуації. Label лише пов’язує блок із дозволеним джерелом і сама не доводить його точність. Перевірте контроль `18:30 [C1]` та відхилення `21:00 [C1]`, вигаданого твердження, блоку з чужим label, uncited tail і порожньої citation. Невалідний output не має дійти до HTTP-відповіді чи змінити локальну session history; окремі тести перевіряють, що `create` і `save` не викликаються. Нерелевантний запит повертає no_relevant_context до генерації, modelCallCount=0 і не змінює стан розмови. П’ять refusal eval cases мають дати Result: 5/5. Звіряйте active, failed, todo та skipped counts.

Звичайні unit/eval перевірки офлайн. Live-запит необов’язковий і позначається окремо.

## Дані й межі

Скопіюйте lesson-06-rag-openrouter/data/prepared-index.ts окремим кроком roadmap. Це окремий наданий ресурс, а не попередній solution. Не додавайте .env, runtime JSON, реальні документи, node_modules або build output.

## Фінальна студентська перевірка

Після реалізації в `my-dev/` виконайте `yarn student:check 06 openrouter`: команда перевіряє код кандидата, тести, offline eval, typecheck, lint і форматування в ізольованому workspace.
