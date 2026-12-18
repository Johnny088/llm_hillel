# Starter guide – початкова оцінювальна дельта

## Мета, цінність та опис проєкту

### 🎯 Мета проєкту

Заповнити лише новий eval-шар над готовим Content Review. Результатом стає перевірка dataset, реального успадкованого service, deterministic grading, judge для rubric-кейсів і порівнюваний звіт.

### 💎 Практична цінність застосунку

Повторний набір сценаріїв дає змогу побачити наслідок зміни моделі або правил на тих самих прикладах. Відокремлення `failed` від `errored` показує, чи не пройшла якість відповіді, чи вимірювання не змогло завершитися.

### ⚙️ Що робить застосунок

Початковий starter зберігає лише 131 файлів готової Lesson 10 OpenRouter solution. Під час завдання студент створює 26 файлів Lesson 11: 11 модулів source, 11 відповідних тестів, два scripts і два eval-файли з окремими cases та runner. Готові файли є в canonical solution. Completion gate перевіряє повноту створеної дельти, а не лише наявність шаблону.

## Межа реалізації

Реалізується adapter, який запускає `ContentReviewService` і продовжує той самий thread після Human-in-the-loop рішення; deterministic graders і статуси; Zod-перевірка judge output; збір latency, usage, cache-спостережень і вартості; послідовне fast/main порівняння на однаковому fingerprint.

Успадковані graph, service, routes, generator та `resolveModel` залишаються основою. Новий код вимірює запити через успадкований resolver. Fast/main – профілі експерименту з фактичними model і routing параметрами в звіті. Таблиця та routing text містять boolean наявності ключа і повний SHA-256 fingerprint непорожнього `prompt_cache_key`, але не його значення; відсутній або порожній ключ має `unavailable`. `provider.sort` і різні cache keys визначають маршрутизацію та ізоляцію профілів; cache hit не гарантується.

Серед успадкованих тестів залишається regression case активного скасування
Report Workflow на межах трьох Workers; дивіться [тест Lesson 08](../lesson-08-multi-agent-workflow-openrouter/solution/tests/report-workflow.test.ts).

Технічна помилка judge, невалідна структурована відповідь або виняток мають статус `errored`. Валідний результат, що не відповідає критерію чи порогу, має статус `failed`. Judge не викликається, якщо deterministic перевірка вже відхилила case.

Evaluation mode передається grader-у явно. Лише
`retry-limit-generic-course-promo` отримує optional `liveExpected` за тією самою
суворою схемою. Offline expectation
`retry-limit-generic-course-promo` лишається точним; лише live expectation цього
кейсу дозволяє схвалення з першої або другої спроби за умови знижки й назви
TypeStart. Dataset із 12 cases, threshold 70% та offline fixtures не змінюються.

## Порядок роботи

1. Звірити canonical scaffolding verifier та очікуваний перелік відсутніх 26 файлів.
2. Додати adapter до успадкованого service та перевірити start/resume без зовнішнього виклику моделі.
3. Реалізувати graders і runtime-валідацію rubric-відповіді judge.
4. Додати спостереження й зберігати відомі метрики незалежно. За 120 input і 20 cache-read токенів hit rate дорівнює `20 / 120`, навіть коли cache-write відсутній або `null`. В цьому випадку `cacheWriteTokens` має значення `unavailable`. Явний нуль є виміряним значенням. Cost estimate обчислювати лише за повного коректного usage, відомої моделі, повного тарифу й стандартного service tier. Provider-reported cost лишається окремим фактичним значенням.
5. Запустити fast і main на одному dataset; перевірити, що звіт показує фактичні конфігурації та fingerprint.
6. Виконати student completion gate і offline eval за командами в [README практики](README.md).

В [roadmap-code-guide.md](roadmap-code-guide.md) зібрано повну реалізацію та перевірки. Він є єдиним джерелом runnable code payload для цього starter.

Успадкований Report Workflow переводить локальні `[n]` кожного research brief в номери спільного списку джерел за URL після обрізання пробілів. Повторні URL зберігають один глобальний номер, а невалідний локальний індекс відхиляється до Writer. Форма `[n](url)` зберігає URL-посилання під час перенумерації. Ті самі нормалізовані briefs передаються Reviewer і на кожну revision; регресійний контракт покриває [тест Lesson 08](../lesson-08-multi-agent-workflow-openrouter/solution/tests/report-workflow.test.ts).

## Контракт міток цитування успадкованого Agent Loop

Завершений Agent Loop створює стан міток для кожного `AgentLoop.run()`. Відмінна пара «джерело й фрагмент» отримує наступну мітку (`[C1]`, `[C2]` тощо), а повтор тієї самої пари зберігає її мітку в межах запуску. Кожний новий або паралельний запуск починає власну нумерацію з `[C1]`. Ці мітки потрібно відрізняти від числових посилань `[n]` спільного списку в `ReportWorkflow`.

Регресійна перевірка має охопити різні фрагменти в кількох пошуках, сталу мітку для повторної пари та ізольовану нумерацію паралельних запитів. Для Lesson 07 перевірте цей контракт після реалізації нового циклу в starter; в наступних заняттях збережіть готову основу.
