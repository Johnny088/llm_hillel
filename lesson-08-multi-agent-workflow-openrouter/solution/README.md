# Lesson 08 OpenRouter – solution

Готовий solution збирає звіт через два паралельні Researcher Worker, Writer і Reviewer. Локальний HTTP smoke перевіряє маршрут і життєвий цикл server без мережі та ключа OpenRouter.

Unit-тести перевіряють активне скасування після старту Researcher, Writer і
Reviewer. Workflow має завершитися з `AbortError`, не запускаючи наступного
Worker або revision. Перевірка forwarding спільного signal сама по собі не
покриває цей сценарій; керовані deferred promises працюють без sleep і мережі.

## Найкоротша локальна перевірка

Відкрийте термінал у корені репозиторію, де лежить `package.json`, і виконайте:

```powershell
yarn smoke:lesson08:openrouter:solution
```

Smoke запускає тимчасовий локальний HTTP server, надсилає synthetic запит до `/api/workflow/report` з тестовими Workers, перевіряє маршрут і зупиняє server після перевірки. Успіх позначений рядком:

```text
PASS Lesson 08 local smoke: health=200, loop=200, workflow=200, researchers=2, writer=1, reviewer=1
```

Це локальний контрактний тест. Він не звертається до OpenRouter і не підтверджує доступність моделі чи web search. Suite перевіряйте за фактичним підсумком runner-а без `failed`, `todo` чи `skipped`; workflow eval проходить 6/6, успадкований Agent Loop eval – 7/7.

## Live workflow demo

Для живої відповіді потрібен власний `OPENROUTER_API_KEY` у кореневому `.env`. Підготуйте залежності один раз командою `yarn install --immutable`, перевірте локальне значення `OPENROUTER_API_KEY`, потім запустіть:

```powershell
yarn demo:lesson08:openrouter:solution
```

CLI demo напряму запускає workflow для synthetic теми `Практичні можливості та ризики AI-агентів у навчанні`, а потім друкує використану модель, статус, текст звіту та метрики. Виклик виконує кілька model calls і може витрачати баланс. Точний текст, usage та результат залежать від провайдера.

Live-запит виконує два web search і кілька model calls, тому може витрачати баланс. Не передавайте приватні документи, персональні дані чи секрети.

## Ручний HTTP сценарій

Для безпосередньої роботи з API додайте `OPENROUTER_API_KEY` до кореневого `.env`. Відкрийте два термінали з кореня репозиторію. У першому запустіть server:

```powershell
yarn dev:lesson08:openrouter:solution
```

Server працює у foreground і не повертає prompt до зупинки. Графічного інтерфейсу немає. У другому надішліть запит:

```powershell
$requestBody = @{ message = "Можливості та ризики AI-агентів у медицині" } | ConvertTo-Json
Invoke-RestMethod -Uri "http://127.0.0.1:3000/api/workflow/report" -Method Post -ContentType "application/json" -Body $requestBody
```

У відповіді перевірте `status`, `topic`, `text`, `sources` і `metrics`. Успішна відповідь має HTTP `200`, non-empty звіт із Markdown citation links і окремий список джерел. `approved` означає, що Reviewer схвалив текст; `limit_reached` повертає останній варіант після двох допрацювань. Змінний текст моделі не є стабільним критерієм. Зупиніть server в першому вікні через `Ctrl+C`.

## Порядок workflow

Supervisor паралельно запускає дослідження можливостей і ризиків. Коли обидві відповіді перевірені, citations об'єднані й дедупліковані за обрізаним URL; локальні `[n]` в кожному brief переводяться на номери спільного списку до Writer і Reviewer. Невалідний локальний індекс відхиляється, а початкові briefs і джерела залишаються доступними для revisions, а формат `[n](url)` зберігає URL-посилання під час перенумерації. Writer формує JSON за strict schema; код перетворює його на звіт і створює посилання зі списку перевірених джерел. Reviewer повертає `approved` з порожнім feedback або `revise` з конкретними зауваженнями. За revision Writer повторно отримує оригінальні briefs і sources разом із feedback. Дозволено максимум дві revision. Після останнього `revise` workflow повертає `limit_reached` і не викликає Workers іще раз.

Фінальні metrics підсумовують виклики Researcher, Writer і Reviewer, кількість revisions, model calls, token usage, унікальні sources та duration. Якщо provider не повернув вартість або кількість web searches у metadata, ці значення залишаються невідомими.

inputTokens, outputTokens і otalTokens мають бути цілими невід’ємними значеннями. Кожне поле є окремою сумою usage за двома Researcher та реально виконаними викликами Writer і Reviewer; total дорівнює сумі input та output. Невикористаний draft не додає usage.

## Автоматичні перевірки

```powershell
yarn verify:lesson08:openrouter:continuity
yarn test:lesson08:openrouter:solution
yarn eval:lesson08:openrouter:solution
yarn eval:lesson08:openrouter:solution:agent-loop
yarn eval:lesson08:openrouter:solution:workflow
yarn smoke:lesson08:openrouter:solution
yarn build:lesson08:openrouter:solution
yarn check:lesson08:openrouter:solution
```

Workflow eval використовує recorded responses. Команди `yarn eval:lesson08:openrouter:solution:catalog` і `yarn eval:lesson08:openrouter:solution:live` запускають успадковані Lesson 07 provider/catalog evaluators; вони не є live eval нового Report Workflow. Команда `demo:lesson08:openrouter:solution` напряму запускає live Report Workflow CLI. Дивіться [опис eval](../evals/README.md).

## Обмеження й типові помилки

- Початковий `starter/` не містить маршруту `POST /api/workflow/report`; додайте його в candidate за roadmap перед перевіркою завершення.
- `OPENROUTER_API_KEY` missing означає, що запущено live сценарій без локального ключа; offline tests і smoke ключа не потребують.
- `limit_reached` є контрольованим завершенням, а не provider error. Перегляньте Reviewer feedback та source material.
- Timeout або HTTP `429` належать live boundary. Перевірте повідомлення провайдера й поточний quota; не прирівнюйте recorded eval до live результату.
- `EADDRINUSE` означає, що порт уже зайнятий. Завершіть попередній локальний server або задайте вільний `PORT`.

Workflow eval проходить лише коли фактичні спроби Worker і повні чернетки відповідають сценарію, фінальний відрендерений текст точно збігається з незалежним очікуваним значенням, а всі обов’язкові метрики присутні та правильні. Лічильники Reviewer/revision самі не визначають результат. Помилкові сценарії мають завершитися без успішного звіту чи вигаданих метрик; записані fixtures перевіряють локальний контракт, а не live-провайдера.
