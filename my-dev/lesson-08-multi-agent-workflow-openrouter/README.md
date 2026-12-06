# Lesson 08 OpenRouter – starter

Цей стан містить повну готову основу Lesson 07 OpenRouter. Нову дельту Report Workflow потрібно реалізувати у власному candidate за [roadmap](../roadmap-code-guide.md); `starter/` є canonical source і не редагується для виконання завдання.

## Як перевірити успадковану основу

Відкрийте термінал у корені клонованого репозиторію з `package.json` і виконайте:

```powershell
yarn verify:lesson08:openrouter:scaffolding
yarn test:lesson08:openrouter
yarn eval:lesson07:openrouter:solution
yarn eval:lesson07:openrouter:solution:agent-loop
```

Scaffolding verifier перевіряє успадковану основу та відповідний README Lesson 08. Запишіть фактичні підсумки успадкованої тестової suite; її розмір може змінюватися. refusal eval має дати 5/5, а Agent Loop eval – 7/7.

## Що готове та що треба додати

Готові попередні routes, конфігурація OpenRouter, Agent Loop, RAG, memory, MCP і всі їхні локальні перевірки. Не копіюйте цей каталог у власний candidate і не переписуйте його модулі.

Успадкований Agent Loop зберігає мітки пошуку в межах кожного `AgentLoop.run()`: відмінні пари джерело/фрагмент отримують наступні `[C1]`, `[C2]`, повтор тієї самої пари зберігає мітку, а окремі чи паралельні запуски нумеруються незалежно з `[C1]`. Цей контракт окремий від числової нумерації джерел Report Workflow.

У candidate потрібно додати Report Workflow: два паралельні Researcher Worker; перевірені та дедупліковані citations; structured output Writer; рішення Reviewer `approved` або `revise`; не більше двох revision; cancellation і метрики; `POST /api/workflow/report` та потрібне wiring. Повний перелік файлів і commands наведено у [маршруті студента](../student-guide.md) та [roadmap](../roadmap-code-guide.md).

## Де переглянути готовий результат

Після виконання завдання можна запустити готовий сценарій із solution:

```powershell
yarn smoke:lesson08:openrouter:solution
```

Він використовує локальні mocks і не потребує API key. Продовжуйте з [гайдом міграції](../dev-migration-guide.md), потім звірте власну реалізацію з [solution README](../solution/README.md).

Успадкований Report Workflow eval зберігає шість поведінкових сценаріїв: схвалення одразу, після однієї та двох revisions, зупинку після третього `revise`, помилку Reviewer та невалідне рішення Reviewer. Основний набір із шести сценаріїв має щонайменше п’ять різних непорожніх тем після обрізання крайніх пробілів. Вимога про різноманітність тем стосується стандартного набору; перевірка одного окремого кейсу не замінює повний eval. Тема з `case.topic` передається до кожного фактичного виклику Worker, а результат повертає її обрізаний варіант як `result.topic`.

Успішний кейс звіряє фактичні спроби Worker, повні чернетки та фінальний відрендерений текст із незалежним очікуваним значенням. `inputTokens`, `outputTokens` і `totalTokens` мають бути цілими невід’ємними числами. Кожне поле окремо дорівнює сумі usage двох Researcher і реально виконаних викликів Writer та Reviewer; `totalTokens` додатково дорівнює сумі input та output. Невикористаний хвостовий draft не рахується.

Кейс відхиляє правильний total із неправильним поділом input/output, узгоджену завищену трійку або пропущений Reviewer usage. Error cases перевіряють спостережені виклики та помилку без вигаданих метрик успішного звіту. Recorded fixtures підтверджують локальний контракт, а не live-поведінку провайдера.

## Фінальна студентська перевірка

Після реалізації в `my-dev/` виконайте `yarn student:check 08 openrouter`: команда перевіряє код кандидата, тести, offline eval, typecheck, lint і форматування в ізольованому workspace.
