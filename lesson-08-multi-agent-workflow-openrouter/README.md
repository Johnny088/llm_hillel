# Lesson 08 OpenRouter – звіт із кількох ролей

Практика додає до готової основи Agent Loop керований маршрут `POST /api/workflow/report`. Два Researcher Worker паралельно збирають факти й URL-джерела, Writer формує структурований звіт, а Reviewer схвалює його або просить обмежене допрацювання.

## Як перевірити готовий результат

Відкрийте термінал у корені клонованого `ai-agents-for-developers-practical`, де розташований `package.json`. Для повного локального сценарію ключ OpenRouter не потрібен:

```powershell
yarn test:lesson08:openrouter:solution
yarn eval:lesson08:openrouter:solution:workflow
yarn smoke:lesson08:openrouter:solution
yarn build:lesson08:openrouter:solution
```

Під час перевірки фіксуйте фактичні candidate і source-bound підсумки та статус кожного workflow eval case; очікувані кількості не закодовані в цьому гайді й можуть змінюватися разом із suite. Smoke запускає локальний HTTP-сервер із підставними Workers, перевіряє `/health`, успадкований Agent Loop і новий маршрут та друкує `PASS Lesson 08 local smoke` із HTTP статусами та метриками викликів. Це локальна перевірка контракту, а не запит до провайдера.

Unit-тести workflow перевіряють активне скасування на межах Researcher, Writer
і Reviewer. Після старту Worker скасування спільного signal та звільнення
deferred promise мають завершити workflow з `AbortError`, без наступного Worker
або revision. Перевірка лише передавання signal недостатня. Сценарії не
використовують sleep або мережеві виклики.

## Що надсилається й повертається

Маршрут приймає JSON з темою звіту:

```json
{
  "message": "Практичні можливості та ризики AI-агентів у навчанні"
}
```

Успішна відповідь має HTTP `200` і містить статус, нормалізовану тему, Markdown-текст із citation-посиланнями, список джерел та метрики. Фактичні числа викликів, токенів і тривалості залежать від сценарію. У live-запуску формулювання й usage також залежать від відповіді провайдера.

## Що будується в роботі

Starter починається з фізично успадкованої основи `lesson-07-agent-loop-openrouter/solution/`. Відстежувані файли копіюються без змін, крім кореневого `README.md`. Попередні маршрути, Agent Loop, RAG (retrieval-augmented generation – пошук матеріалів із подальшою генерацією), memory, MCP (Model Context Protocol – підключення зовнішніх інструментів) та конфігурація OpenRouter уже готові.

Нова дельта – Report Workflow. Supervisor в коді задає порядок кроків: два незалежні research-запити стартують через `Promise.all`, citations перевіряються й дедуплікуються, Writer створює structured output, Reviewer повертає `approved` або `revise`. Локальні `[n]` в кожному brief до Writer переводяться на глобальні індекси за обрізаним URL; формат `[n](url)` зберігає URL-посилання під час перенумерації. За `revise` Writer отримує початкові briefs із цими номерами, спільні джерела та відгук Reviewer. Дозволено одну чернетку й максимум два допрацювання. Після третьої відмови процес повертає останню чернетку зі статусом `limit_reached`.

Поточне заняття не додає динамічний вибір ролей, окремі сесії агентів, черги чи A2A SDK. Розподіл ролей і межі викликів контролює звичайний TypeScript-код.

## Маршрут роботи

1. Прочитайте [маршрут студента](./student-guide.md) та [домашнє завдання](./homework.md).
2. Створіть candidate за [гайдом переходу](./dev-migration-guide.md). Наявну папку не перезаписуйте.
3. Звірте готову основу й нові робочі файли у [гайді starter](./starter-code-guide.md).
4. Додавайте нову поведінку за [roadmap із повними payload-ами](./roadmap-code-guide.md), не копіюючи каталог `solution/`.
5. Виконайте candidate gate та локальну оцінку командами з roadmap і перевірте фактичні підсумки тестів.

## Межі перевірки

| Що перевіряється                            | Команда                                                                                           | Провайдерський ключ |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------- |
| Фізичне успадкування та початковий scaffold | `yarn verify:lesson08:openrouter:scaffolding`                                                     | ні                  |
| Успадкована основа Lesson 07                | `yarn test:lesson07:openrouter:solution`                                                          | ні                  |
| Власний candidate після реалізації          | `yarn verify:my:lesson08:openrouter`                                                              | ні                  |
| Candidate evals                             | `yarn eval:my:lesson08:openrouter`                                                                | ні                  |
| Solution workflow eval                      | `yarn eval:lesson08:openrouter:solution:workflow`                                                 | ні                  |
| Локальна HTTP-поведінка                     | `yarn smoke:lesson08:openrouter:solution`                                                         | ні                  |
| Успадковані Lesson 07 catalog і live eval   | `yarn eval:lesson08:openrouter:solution:catalog` та `yarn eval:lesson08:openrouter:solution:live` | так                 |
| Новий Report Workflow CLI demo              | `yarn demo:lesson08:openrouter:solution`                                                          | так                 |

Успішний офлайн eval працює на записаних відповідях і перевіряє контракт, але не підтверджує доступність моделі чи пошуку зараз. Успадковані live evaluators перевіряють provider/catalog контракти Lesson 07; новий CLI demo окремо передає синтетичну тему до Report Workflow runtime і може витрачати кошти.

## Пов'язані документи

- [Опис готової основи starter](./starter-code-guide.md)
- [Покрокова реалізація](./roadmap-code-guide.md)
- [Оцінювання](./evals/README.md)
- [Готовий solution](./solution/README.md)

Workflow eval зберігає шість поведінкових сценаріїв: схвалення одразу, після однієї та двох revisions, зупинку після третього `revise`, помилку Reviewer та невалідне рішення Reviewer. Основний набір із шести сценаріїв має щонайменше п’ять різних непорожніх тем після обрізання крайніх пробілів. Вимога про різноманітність тем стосується стандартного набору; перевірка одного окремого кейсу не замінює повний eval. Тема з `case.topic` передається до кожного фактичного виклику Worker, а результат повертає її обрізаний варіант як `result.topic`.

Успішний кейс звіряє фактичні спроби Worker, повні чернетки та фінальний відрендерений текст із незалежним очікуваним значенням. `inputTokens`, `outputTokens` і `totalTokens` мають бути цілими невід’ємними числами. Кожне поле окремо дорівнює сумі usage двох Researcher і реально виконаних викликів Writer та Reviewer; `totalTokens` додатково дорівнює сумі input та output. Невикористаний хвостовий draft не рахується.

Кейс відхиляє правильний total із неправильним поділом input/output, узгоджену завищену трійку або пропущений Reviewer usage. Error cases перевіряють спостережені виклики та помилку без вигаданих метрик успішного звіту. Recorded fixtures підтверджують локальний контракт, а не live-поведінку провайдера.
