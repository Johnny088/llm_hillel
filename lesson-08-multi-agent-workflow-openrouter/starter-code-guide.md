# Lesson 08 OpenRouter – що містить starter

## Мета, цінність та опис проєкту

### 🎯 Мета проєкту

Відрізнити готову основу Agent Loop від нової дельти Report Workflow. Попередній застосунок уже працює; в власному candidate додаються нові Worker-контракти, Supervisor, інтеграція HTTP маршруту, перевірки й оцінювання.

### 💎 Практична цінність застосунку

Паралельний збір фактів скорочує послідовне очікування й охоплює два аспекти теми. Writer отримує перевірені briefs та індексований список джерел. Reviewer перевіряє чернетку та може попросити конкретне виправлення, зберігаючи кількість повторів в встановленій межі.

### ⚙️ Що робить застосунок

Starter уже обслуговує маршрути попередніх занять і Agent Loop. В starter немає нової реалізації Report Workflow і немає нового маршруту, який повертає HTTP 501. Його коренева папка є базою для створення власного candidate за інструкцією міграції. Solution показує завершену дельту: два Researcher Worker, Writer, Reviewer, citation validation, cancellation, metrics і HTTP wiring.

## Фізично успадкована основа

`starter/` продовжує `lesson-07-agent-loop-openrouter/solution/`. Успадковану основу й рольовий README перевіряє `yarn verify:lesson08:openrouter:scaffolding`. Перевірка успадкованих сценаріїв запускається командою `yarn student:test 08 openrouter` для кандидатної копії в `my-dev/`; записуйте фактичні підсумки runner-а, а не очікуйте фіксовану кількість.

Попередні модулі вже надають Express app і спільну обробку HTTP-помилок, схеми запитів, OpenRouter client і ролі моделей, Agent Loop, cancellation, RAG, memory та MCP. Маршрут `POST /api/agent/loop` має лишатися доступним після інтеграції нового маршруту. Ці файли не потрібно копіювати з `solution/` або реалізовувати заново.

## Нова дельта в власному candidate

Нові модулі створюються тільки в `my-dev/lesson-08-multi-agent-workflow-openrouter/`:

- `src/services/report-workflow.ts` описує provider-neutral типи й Supervisor;
- `src/services/openrouter-report-workers.ts` адаптує Researcher, Writer і Reviewer до успадкованого OpenRouter Responses API;
- `src/demo-report-workflow.ts` напряму запускає live workflow для синтетичної теми та друкує модель, статус, звіт і метрики;
- `evals/report-workflow-cases.ts`, `evals/evaluate-report-workflow.ts` та `evals/run-report-workflow.ts` задають dataset і offline оцінювання;
- `scripts/smoke-report-workflow-api.ts` перевіряє локальний HTTP контракт;
- тести сервісу, адаптерів, evals і route активні та не використовують мережу.

`app.ts`, `runtime.ts` і `server.ts` змінюються лише точково: додаються route, фабрика й opt-in demo wiring, а попередня поведінка зберігається. Roadmap називає унікальні anchors і показує точні зміни.

## Контракт виконання

Supervisor запускає research для `opportunities` і `risks` через `Promise.all`. Обидві гілки мають завершитися валідними briefs; некоректна відповідь або cancellation зупиняють workflow до запуску Writer. Джерела дедуплікуються за обрізаним URL, а локальні маркери цитування кожного brief переводяться на індекси спільного списку до Writer та Reviewer. Невалідний локальний індекс відхиляється. Writer використовує лише markers із наданого списку; початкові briefs і джерела зберігаються для revisions; формат `[n](url)` зберігає URL-посилання під час перенумерації. Регресійні unit-тести активного скасування мають починатися після старту Worker, керовано відпускати deferred promise після abort і підтверджувати `AbortError` та відсутність наступного Worker або revision. Перевіряйте forwarding спільного `AbortSignal` окремо; не додавайте sleep чи live calls.

Після Writer Reviewer повертає typed structured decision. `approved` вимагає порожній список feedback, а `revise` – конкретні непорожні зауваження. Кожне наступне допрацювання отримує ті самі початкові briefs і sources разом із feedback. Можливі одна початкова чернетка та два допрацювання. Після третьої відмови останній текст повертається зі статусом `limit_reached`; додатковий виклик Worker не виконується.

## Перевірки

```powershell
yarn verify:lesson08:openrouter:scaffolding
yarn test:lesson08:openrouter
yarn eval:lesson07:openrouter:solution
yarn eval:lesson07:openrouter:solution:agent-loop
```

Дві eval-команди підтверджують успадковані refusal cases 5/5 та Agent Loop 7/7. Нову логіку, точні eval cases і повні payload-и наведено в [roadmap](./roadmap-code-guide.md). Candidate спочатку готується за [гайдом міграції](./dev-migration-guide.md), а не шляхом копіювання `solution/`.

## Контракт міток цитування успадкованого Agent Loop

Завершений Agent Loop створює стан міток для кожного `AgentLoop.run()`. Відмінна пара «джерело й фрагмент» отримує наступну мітку (`[C1]`, `[C2]` тощо), а повтор тієї самої пари зберігає її мітку в межах запуску. Кожний новий або паралельний запуск починає власну нумерацію з `[C1]`. Ці мітки потрібно відрізняти від числових посилань `[n]` спільного списку в `ReportWorkflow`.

Регресійна перевірка має охопити різні фрагменти в кількох пошуках, сталу мітку для повторної пари та ізольовану нумерацію паралельних запитів. Для Lesson 07 перевірте цей контракт після реалізації нового циклу в starter; в наступних заняттях збережіть готову основу.

Workflow eval зберігає шість поведінкових сценаріїв: схвалення одразу, після однієї та двох revisions, зупинку після третього `revise`, помилку Reviewer та невалідне рішення Reviewer. Основний набір із шести сценаріїв має щонайменше п’ять різних непорожніх тем після обрізання крайніх пробілів. Вимога про різноманітність тем стосується стандартного набору; перевірка одного окремого кейсу не замінює повний eval. Тема з `case.topic` передається до кожного фактичного виклику Worker, а результат повертає її обрізаний варіант як `result.topic`.

Успішний кейс звіряє фактичні спроби Worker, повні чернетки та фінальний відрендерений текст із незалежним очікуваним значенням. `inputTokens`, `outputTokens` і `totalTokens` мають бути цілими невід’ємними числами. Кожне поле окремо дорівнює сумі usage двох Researcher і реально виконаних викликів Writer та Reviewer; `totalTokens` додатково дорівнює сумі input та output. Невикористаний хвостовий draft не рахується.

Кейс відхиляє правильний total із неправильним поділом input/output, узгоджену завищену трійку або пропущений Reviewer usage. Error cases перевіряють спостережені виклики та помилку без вигаданих метрик успішного звіту. Recorded fixtures підтверджують локальний контракт, а не live-поведінку провайдера.
