# Lesson 13 OpenRouter – маршрут викладача

## Мета, цінність і поведінка застосунку

### 🎯 Мета проєкту

Під’єднати Catalog Agent до PostgreSQL/pgvector зі tenant-scoped пошуком і контрольованим записом.

### 💎 Практична цінність застосунку

Студенти бачать, як параметризований SQL, ролі БД та audit event обмежують наслідки агентного tool call.

### ⚙️ Що робить застосунок

`src/catalog-agent.ts` маршрутизує дозволені tools, `src/catalog-repository.ts` виконує SQL, а `src/catalog-embeddings.ts` формує embeddings лише для semantic search.

## Послідовність live coding

Викладацький live coding для поточної теми також відбувається в кандидатній `my-dev/lesson-13-databases-openrouter/`. Одноразово створіть її командою `yarn student:init 13 openrouter`; canonical `starter/` і `solution/` залишаються джерелами для читання, а не місцем редагування.

1. Відкрийте schema/bootstrap та `src/catalog-database.ts`. Поясніть tenant id і різницю між app reader та writer role.
2. Простежте tool із `src/catalog-tools.ts` до `src/catalog-repository.ts`; параметри SQL передаються окремо від запиту.
3. Порівняйте keyword search та vector search. `src/testing/deterministic-embeddings.ts` прибирає залежність від live embedding provider в integration test.
   Seed оновлює відсутній вектор або вектор іншої моделі. При переході між offline та OpenRouter seed запускається повторно в вибраному режимі. Live-виклики можуть мати вартість.
4. Прочитайте `integration-tests/postgres-catalog.test.ts`: seed fixture, tenant isolation, policy та audit assertion є доказом локальної БД, не провайдера.
5. Для approval відтворіть інтеграційний процес через `integration-tests/agent-checkpoints.test.ts`: child A створює pending дію й завершується; child B в новому Node-процесі та з новим pool відновлює той самий thread, явно підтверджує дію й перевіряє запис та очищення pending стану. Використовується локальна детермінована модель, не OpenRouter.

## Контрольні точки з відповідями

Успадкований Report Workflow зберігає перевірку активного скасування на
межах Researcher, Writer і Reviewer; дивіться [unit-тест Lesson 08](../lesson-08-multi-agent-workflow-openrouter/solution/tests/report-workflow.test.ts).

- Семантичний пошук використовує vector dimension з контракту та tenant filter. Запит іншого tenant не повертає рядків навіть за близького embedding.
- SQL input є bind parameter; значення не конкатенується як SQL fragment.
- Write tool виконується лише після allow/policy check і залишає очікуваний audit record.
- Запитайте, навіщо integration test має окрему БД: він перевіряє реальний SQL semantics, тоді як unit test лише мокає repository.

В [тестах метрик](solution/tests/pricing.test.ts) покажіть, які суми доступні, коли лише один виклик повернув `total_tokens`. Роботу пошуку в PostgreSQL підтверджують окремі інтеграційні сценарії.

## Команди еталона

Для власних перевірок кандидатної копії використовуйте `yarn student:test 13 openrouter`, `yarn student:eval 13 openrouter` і `yarn student:check 13 openrouter`. Unit-тести не потребують PostgreSQL. Для eval і completion підготуйте окрему disposable database за [гайдом](dev-migration-guide.md); інструкція там містить точні змінні й обмеження стандартного persistent Compose. Команди нижче явно запускають канонічний solution.

```powershell
corepack yarn test:lesson13:openrouter:solution
corepack yarn eval:lesson13:openrouter:catalog
corepack yarn check:lesson13:openrouter:solution
```

Успадкований Report Workflow переводить локальні `[n]` кожного research brief в номери спільного списку джерел за URL після обрізання пробілів. Повторні URL зберігають один глобальний номер, а невалідний локальний індекс відхиляється до Writer. Форма `[n](url)` зберігає URL-посилання під час перенумерації. Ті самі нормалізовані briefs передаються Reviewer і на кожну revision; регресійний контракт покриває [тест Lesson 08](../lesson-08-multi-agent-workflow-openrouter/solution/tests/report-workflow.test.ts).

## Демонстрація міток цитування Agent Loop

Покажіть один запрограмований виклик `AgentLoop.run()` з двома викликами `search_course_knowledge`, що повертають різні фрагменти. Перший отримує `[C1]`, другий – `[C2]`; повтор першої пари джерело/фрагмент зберігає `[C1]`. Окремий або паралельний запуск починає власну нумерацію з `[C1]`. Поясніть, що цей контекст діє лише в межах одного запуску, а `ReportWorkflow` окремо нумерує посилання на спільний список як `[n]`.

Регресійне очікування охоплює різні фрагменти в одному запуску, сталу мітку для повторної пари та незалежну нумерацію паралельних запусків.

Успадкований Report Workflow eval зберігає шість поведінкових сценаріїв: схвалення одразу, після однієї та двох revisions, зупинку після третього `revise`, помилку Reviewer та невалідне рішення Reviewer. Основний набір із шести сценаріїв має щонайменше п’ять різних непорожніх тем після обрізання крайніх пробілів. Вимога про різноманітність тем стосується стандартного набору; перевірка одного окремого кейсу не замінює повний eval. Тема з `case.topic` передається до кожного фактичного виклику Worker, а результат повертає її обрізаний варіант як `result.topic`.

Успішний кейс звіряє фактичні спроби Worker, повні чернетки та фінальний відрендерений текст із незалежним очікуваним значенням. `inputTokens`, `outputTokens` і `totalTokens` мають бути цілими невід’ємними числами. Кожне поле окремо дорівнює сумі usage двох Researcher і реально виконаних викликів Writer та Reviewer; `totalTokens` додатково дорівнює сумі input та output. Невикористаний хвостовий draft не рахується.

Кейс відхиляє правильний total із неправильним поділом input/output, узгоджену завищену трійку або пропущений Reviewer usage. Error cases перевіряють спостережені виклики та помилку без вигаданих метрик успішного звіту. Recorded fixtures підтверджують локальний контракт, а не live-поведінку провайдера.

## Перевірка успадкованого Content Review

В стартовій копії та готовому рішенні перевірити `tests/security-evals.test.ts`. Два контрольні тести навмисно імітують пропущену перевірку теми й витік адреси лише в `interrupt.draft` після `resumeReview()`. Кожне порушення має змінити результат відповідного сценарію на `failed`. Штатні сценарії мають пройти.
