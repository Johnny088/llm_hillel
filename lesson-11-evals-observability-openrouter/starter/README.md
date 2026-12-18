# Lesson 11 – starter

Це незавершена студентська версія. Вона містить готову 131-файлову основу Lesson 10 OpenRouter. Нових eval-файлів тут ще немає: студент створює 26-файлову дельту поверх основи. Graph, Content Review service, routes, generator і `resolveModel` вже належать успадкованому фундаменту.

Package-команди запускаються з кореня практичного репозиторію, де лежить `package.json`. Окремий сервер для eval-практики не стартує: runner викликає service в тому самому процесі.

## Результат роботи

Потрібно завершити adapter, deterministic graders, judge зі структурованою відповіддю, observability та fast/main comparison. Після завершення той самий dataset і rubric мають проходити через обидва фактичні model/routing профілі. Звіт показує `passed`, `failed`, `errored`, latency, usage, cache observations і cost або `unavailable`.

Початковий canonical scaffolding verifier перевіряє лише незавершений шаблон. Він не доводить виконання завдання. Student completion gate має підтвердити повну активну реалізацію; самостійне видалення TODO не проходить критерій.

## Порядок виконання

1. Запустити canonical scaffolding verifier і записати початкові active/TODO counts.
2. Реалізувати adapter, що викликає готовий Content Review service та підтримує resume після Human-in-the-loop рішення.
3. Додати deterministic checks до звернення judge. Розділити неякісний результат (`failed`) і технічний збій (`errored`).
4. Перевіряти judge output через Zod та rubric constraints.
5. Збирати окремі agent/judge спостереження й не підставляти нулі замість відсутніх метрик.
6. Порівнювати fast/main за однаковим dataset fingerprint та фіксувати фактичні model/routing parameters.
7. Пройти completion gate та offline eval.

Явно передавайте режим grader-у. Для `retry-limit-generic-course-promo` збережіть точне offline очікування двох невдалих спроб і `retry_limit_reached`. Для live того самого кейсу дозвольте схвалення з першої або другої спроби лише зі знижкою та назвою TypeStart; решта 11 cases використовують попередні очікування. Dataset лишається з 12 cases, threshold – 70%, а offline fixtures з двома невдалими чернетками не змінюються.

```bash
yarn check:lesson11:openrouter:starter
yarn verify:lesson11:openrouter:completion lesson-11-evals-observability-openrouter/starter
```

Студент створює копію командою `yarn student:init 11 openrouter` і додає дельту лише в `my-dev/lesson-11-evals-observability-openrouter/`. Успадковані тести можуть бути зеленими до реалізації нової теми, тому після роботи потрібен `yarn student:check 11 openrouter`. Внутрішній [гайд переходу викладача](../dev-migration-guide.md) не описує студентський маршрут.

Для повних файлів і перевірок див. [roadmap-code-guide.md](../roadmap-code-guide.md). Результат готової реалізації можна порівняти з [solution](../solution/README.md).

Успадкований Report Workflow eval зберігає шість поведінкових сценаріїв: схвалення одразу, після однієї та двох revisions, зупинку після третього `revise`, помилку Reviewer та невалідне рішення Reviewer. Основний набір із шести сценаріїв має щонайменше п’ять різних непорожніх тем після обрізання крайніх пробілів. Вимога про різноманітність тем стосується стандартного набору; перевірка одного окремого кейсу не замінює повний eval. Тема з `case.topic` передається до кожного фактичного виклику Worker, а результат повертає її обрізаний варіант як `result.topic`.

Успішний кейс звіряє фактичні спроби Worker, повні чернетки та фінальний відрендерений текст із незалежним очікуваним значенням. `inputTokens`, `outputTokens` і `totalTokens` мають бути цілими невід’ємними числами. Кожне поле окремо дорівнює сумі usage двох Researcher і реально виконаних викликів Writer та Reviewer; `totalTokens` додатково дорівнює сумі input та output. Невикористаний хвостовий draft не рахується.

Кейс відхиляє правильний total із неправильним поділом input/output, узгоджену завищену трійку або пропущений Reviewer usage. Error cases перевіряють спостережені виклики та помилку без вигаданих метрик успішного звіту. Recorded fixtures підтверджують локальний контракт, а не live-поведінку провайдера.
