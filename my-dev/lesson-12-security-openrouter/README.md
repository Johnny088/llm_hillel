# Lesson 12 – чиста основа starter

Цей starter містить 157 успадкованих файлів Lesson 11 та не містить реалізації security delta. Початковий стан навмисно має нуль файлів Lesson 12 і нуль `TODO`.

## Швидкий сценарій

Команди запускаються з кореня клонованого практичного репозиторію, де розташований `package.json`.

```powershell
yarn test:lesson12:openrouter
yarn eval:lesson12:openrouter
```

Перший запуск перевіряє успадковану основу; другий показує початковий стан security набору. Це не доводить завершення власної роботи.

## Що реалізується

Одноразово створити кандидатну копію командою `yarn student:init 12 openrouter`, потім додати нові файли в `my-dev/lesson-12-security-openrouter/` за повним walkthrough в [`../roadmap-code-guide.md`](../roadmap-code-guide.md). Не змінювати canonical starter. Security layer додає strict tool validation, tenant/resource/permission authorization, approval interrupt, fail-closed guardrails, redaction, безпечні audit codes, MCP manifest gate та combined eval.

## Завершення

Після реалізації перевірити `my-dev/lesson-12-security-openrouter/` командами з [`../dev-migration-guide.md`](../dev-migration-guide.md). Completion gate має перевірити цей каталог і фактично виконані тести. Результат canonical `solution/` не є доказом виконання власної роботи.

Успадкований Report Workflow eval зберігає шість поведінкових сценаріїв: схвалення одразу, після однієї та двох revisions, зупинку після третього `revise`, помилку Reviewer та невалідне рішення Reviewer. Основний набір із шести сценаріїв має щонайменше п’ять різних непорожніх тем після обрізання крайніх пробілів. Вимога про різноманітність тем стосується стандартного набору; перевірка одного окремого кейсу не замінює повний eval. Тема з `case.topic` передається до кожного фактичного виклику Worker, а результат повертає її обрізаний варіант як `result.topic`.

Успішний кейс звіряє фактичні спроби Worker, повні чернетки та фінальний відрендерений текст із незалежним очікуваним значенням. `inputTokens`, `outputTokens` і `totalTokens` мають бути цілими невід’ємними числами. Кожне поле окремо дорівнює сумі usage двох Researcher і реально виконаних викликів Writer та Reviewer; `totalTokens` додатково дорівнює сумі input та output. Невикористаний хвостовий draft не рахується.

Кейс відхиляє правильний total із неправильним поділом input/output, узгоджену завищену трійку або пропущений Reviewer usage. Error cases перевіряють спостережені виклики та помилку без вигаданих метрик успішного звіту. Recorded fixtures підтверджують локальний контракт, а не live-поведінку провайдера.

## Фінальна студентська перевірка

Після реалізації в `my-dev/` виконайте `yarn student:check 12 openrouter`: команда перевіряє код кандидата, тести, offline eval, typecheck, lint і форматування в ізольованому workspace.
