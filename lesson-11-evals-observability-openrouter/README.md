# Lesson 11 – Evals та Observability

Готова solution запускає відтворюваний eval для Content Review і показує результати fast/main на спільному наборі кейсів. В звітах видно якість, технічні помилки, latency, usage, cache-спостереження та cost; відсутні докази мають значення `unavailable`.

## Швидкий запуск

Усі команди запускаються з кореня клонованого практичного репозиторію, де розташований `package.json`. Для локального результату підготовка provider key не потрібна.

```bash
yarn eval:lesson11:openrouter:solution:offline
```

Успіх offline сценарію – два порівнювані звіти для одного dataset fingerprint, очікуваний результат кожного case та фактичні профілі моделі й маршрутизації. Цей запуск не звертається до провайдера й не доводить live-якість або реальну вартість.

Для еталонного runner можна окремо продемонструвати offline результат без provider key:

```bash
node scripts/run-tsx-entrypoint.mjs lesson-11-evals-observability-openrouter/solution/evals/run-observability.ts --offline
```

Це показ offline runner, а не додаткова умова здачі.

## Робоча копія та межі

Студентська робота відбувається в `my-dev/lesson-11-evals-observability-openrouter/`, яку одноразово створює `yarn student:init 11 openrouter`. Canonical `starter/` містить готову основу Lesson 10, а нову дельту студент створює лише в `my-dev/`. Ініціалізація відмовляється перезаписувати наявну папку.

## Що реалізується

Практика продовжує готовий Lesson 10 OpenRouter Content Review. `starter/` і `solution/` зберігають плаский 131-файловий фундамент. Поточна дельта додає 11 source-модулів, 11 тестів, два scripts, окремі eval cases і runner. Успадковані graph, service, routes, generator і `resolveModel` повторно не реалізуються.

Новий adapter запускає успадкований service, grader перевіряє deterministic умови до judge, а judge оцінює лише rubric-кейси. `failed` означає невиконаний критерій; `errored` означає технічний збій оцінювання. Звіт розділяє agent і judge спостереження та не підмінює відсутні значення нулями.

Grader отримує режим явно. Лише `retry-limit-generic-course-promo` має optional `liveExpected` за тією самою суворою схемою. Його offline очікування лишається точним: дві невдалі спроби, `retry_limit_reached`, без знижки та з назвою TypeStart в обох чернетках. Live очікування цього одного кейсу дозволяє схвалення з першої або другої спроби за умови знижки та назви TypeStart; невдалий retry limit, інший бренд або зайві виклики залишаються помилкою. Решта 11 cases використовують чинні очікування. Dataset лишається з 12 cases, поріг success rate – 70%, а offline fixtures не змінюються.

Fast і main порівнюються на тому самому dataset і rubric. Їхні model та routing parameters фіксуються фактично. Для OpenRouter `provider.sort` задає пріоритет пропускної здатності або ціни, а різні `prompt_cache_key` ізолюють профілі через sticky routing. Звіт показує наявність ключа та його повний SHA-256 fingerprint, але не саме значення; відсутній або порожній ключ має `unavailable`. Cache hit не гарантується. Локальний resolver успадкований із Lesson 10.

## Варіанти та перевірки

| Шлях              | Призначення                                                                                           |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| `starter/`        | Готова успадкована основа Lesson 10; нову дельту Lesson 11 додають у `my-dev/`.                       |
| `solution/`       | Еталон повного рішення; придатний для читання та канонічних перевірок.                                |
| `my-dev/`         | Студентська робоча копія для нової дельти Lesson 11 і перевірки її завершеності.                      |
| `solution/evals/` | Новий dataset observability-практики й runner; кореневий Lesson 11 dataset збережений для сумісності. |
| `checkpoints/`    | Проміжних checkpoint немає. Дельта виконується як одна цілісна робота.                                |

Початковий canonical scaffolding verifier і студентський completion gate мають різні цілі. Успадковані тести можуть пройти на початку, але це не доводить виконання дельти Lesson 11. Завершена копія має пройти student-команди на фактичному `my-dev/`. PASS solution не означає PASS студентської роботи.

```bash
# Перевірка незавершеного canonical starter
yarn check:lesson11:openrouter:starter

# Діагностичний gate очікувано відхиляє starter без нової 26-файлової дельти
yarn verify:lesson11:openrouter:completion lesson-11-evals-observability-openrouter/starter

# Offline tests та eval еталонної solution
yarn test:lesson11:openrouter:solution
yarn eval:lesson11:openrouter:solution:offline
yarn check:lesson11:openrouter:solution
```

Для студентської копії використовуйте `yarn student:test 11 openrouter`, `yarn student:eval 11 openrouter` і `yarn student:check 11 openrouter`. Вони перевіряють кандидатну роботу в `my-dev/lesson-11-evals-observability-openrouter/`. Команди з `:solution` перевіряють еталон. [Внутрішня інструкція переходу викладача](dev-migration-guide.md) не є студентським маршрутом.

## Додаткові матеріали

- [Навчальний огляд](student-guide.md)
- [Завдання starter](starter/README.md)
- [Еталон solution](solution/README.md)
- [Домашнє завдання](homework.md)
- [Покрокова реалізація](roadmap-code-guide.md)
- [Внутрішній перехід викладача](dev-migration-guide.md)
