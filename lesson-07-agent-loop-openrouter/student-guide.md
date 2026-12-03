# Lesson 07 OpenRouter – маршрут студента

## Мета, цінність і поведінка застосунку

### 🎯 Мета проєкту

Реалізувати обмежений tool loop, що додає observations до відповіді й має явний stop reason.

### 💎 Практична цінність застосунку

Ви зможете перевірити, як програма валідує дію та припиняє цикл до необмежених повторів.

### ⚙️ Що робить застосунок

`POST /api/agent/loop` виконує allowlisted search після validation і повертає фінальну відповідь або визначену причину зупинки.

Практика виконується в власній копії my-dev/lesson-07-agent-loop-openrouter/. Поточний Lesson 07 starter містить підготовлену основу Lesson 06; попередній solution вручну не переноситься.

## Мета й результат

Додайте POST /api/agent/loop, контрольовані зупинки й безпечний trace до RAG. Застосунок перевіряє model tool call, виконує інструмент і повертає observation. Результат містить фінальний текст або stop reason, без прихованого міркування.

## Послідовність

1. Перегляньте git status --short --branch та збережіть наявну роботу. Для нового candidate одноразово виконайте `yarn student:init 07 openrouter`; команда створює `my-dev/lesson-07-agent-loop-openrouter/` із канонічного starter та відмовляється перезаписувати наявну папку. Якщо роботу вже почато, продовжуйте в існуючому candidate без повторного init.
2. Перевірте основу через yarn verify:lesson07:openrouter:scaffolding, успадковані тести й eval. Початкова відмова completion gate через відсутню Loop дельту очікувана; записуйте фактичні counts.
3. Прочитайте [starter map](./starter-code-guide.md), [homework](./homework.md) і проходьте [roadmap](./roadmap-code-guide.md). Не переписуйте готові маршрути, Conversation Manager, RAG, runtime чи їхні тести.
4. Після реалізації запустіть yarn verify:my:lesson07:openrouter, yarn eval:my:lesson07:openrouter, yarn check:my:lesson07:openrouter та yarn verify:mvp:no-fallback.

## Межі доказів

Candidate перевірки офлайн. Ручний server із власним OpenRouter key передає prompt і tool data провайдеру; використовуйте синтетичний запит і фіксуйте live result окремо. Зупиніть server через Ctrl+C.

## Пов’язані матеріали

- [Homework](./homework.md)
- [Внутрішній викладацький replay](./dev-migration-guide.md)
- [Roadmap](./roadmap-code-guide.md)
- [Solution demo](./solution/README.md)

## Мітки джерел в одному запуску Agent Loop

Кожний `AgentLoop.run()` має окремий контекст нумерації для `search_course_knowledge`. Перший повернений фрагмент отримує `[C1]`, а наступна відмінна пара «джерело й фрагмент» – `[C2]`. Повтор тієї самої пари під час цього запуску зберігає її мітку. Новий або паралельний запуск починає власну нумерацію з `[C1]`; мітки не спільні для розмови чи процесу. Цей формат відрізняється від числових посилань `[n]` в `ReportWorkflow`.

Регресійна перевірка має охопити два пошуки в одному запуску з різними фрагментами (`[C1]`, потім `[C2]`), повтор тієї самої пари джерело/фрагмент зі сталою міткою та незалежну нумерацію паралельних запусків.

## Фінальна студентська перевірка

Після реалізації в `my-dev/` виконайте `yarn student:check 07 openrouter`: команда перевіряє код кандидата, тести, offline eval, typecheck, lint і форматування в ізольованому workspace.
