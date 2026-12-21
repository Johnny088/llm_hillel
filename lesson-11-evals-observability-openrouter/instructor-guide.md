# Lesson 11 OpenRouter – маршрут викладача

## Мета, цінність і поведінка застосунку

### 🎯 Мета проєкту

Перетворити фіксовані evaluation cases на відтворюваний звіт про якість і збої Content Review.

### 💎 Практична цінність застосунку

Розділення невдалої відповіді, помилки виконання та пропущеного case допомагає не маскувати регресію середнім score.

### ⚙️ Що робить застосунок

`src/evaluator.ts` запускає cases, `src/graders.ts` обчислює оцінки, `src/report.ts` формує sanitized summary та success-rate gate.

## Послідовність live coding

Викладацьке live coding також відбувається в кандидатній `my-dev/lesson-11-evals-observability-openrouter/`, а canonical `starter/` і `solution/` залишаються лише джерелами для читання. Одноразово підготуйте candidate командою `yarn student:init 11 openrouter`.

Команда `student:init` коригує відносні посилання в скопійованих Markdown-файлах для роботи з `my-dev/`. Для раніше створеної копії достатньо змінити посилання на roadmap в README на `../../lesson-11-evals-observability-openrouter/roadmap-code-guide.md`, зберігши решту робочих файлів.

1. Відкрийте dataset та `my-dev/lesson-11-evals-observability-openrouter/src/eval-settings.ts`; знайдіть вхід, очікуваний outcome і grader criterion кожного case.
2. Проведіть три case: успішний результат, невідповідь grader-а та виняток runner-а. Прочитайте обробку в `my-dev/lesson-11-evals-observability-openrouter/src/evaluator.ts`, `my-dev/lesson-11-evals-observability-openrouter/src/graders.ts`, `my-dev/lesson-11-evals-observability-openrouter/src/report.ts`.
3. В `my-dev/lesson-11-evals-observability-openrouter/tests/evaluator.test.ts` і `my-dev/lesson-11-evals-observability-openrouter/tests/graders.test.ts` покажіть окремі assertions для passed/failed/errored. Перевірте threshold gate і sanitization.
4. Запустіть `yarn student:test 11 openrouter`, `yarn student:eval 11 openrouter` і `yarn student:check 11 openrouter`; fixture replay є локальною відтворюваною перевіркою, не live model benchmark.

Для успадкованого Report Workflow збережіть regression case активного
скасування трьох Workers із [тесту Lesson 08](../lesson-08-multi-agent-workflow-openrouter/solution/tests/report-workflow.test.ts).

## Контрольні точки з відповідями

- Case з неправильним output має збільшити failed, а exception під час execution – errored; один не слід перейменовувати на інший.
- Success-rate gate порівнює passed частку з явно налаштованим threshold; запитайте, чому загальна кількість важлива для інтерпретації відсотка.
- Mode-specific grading: режим передається явно; live expectation лише `retry-limit-generic-course-promo` допускає схвалення з першої або другої спроби за наявності знижки й назви TypeStart. Offline очікування та fixtures лишаються точними.
- Sanitized error report має приховати secret-like values, лишивши короткий тип/контекст помилки для діагностики.
- Повторний offline run з тим самим fixture має давати ті самі counts.

Порівняльний звіт показує наявність `prompt_cache_key` та його повний SHA-256 fingerprint. Однакові ключі дають однаковий fingerprint, сире значення ключа не виводиться; відсутній або порожній ключ має `unavailable`. Відбиток допомагає відтворити конфігурацію маршрутизації, але сам по собі не доводить cache hit.

Під час розбору usage покажіть незалежність cache-метрик. За 120 input і 20 cache-read токенів hit rate дорівнює `20 / 120`, навіть коли cache-write відсутній або `null`. Тоді `cacheWriteTokens` має значення `unavailable`. Явний нуль від провайдера зберігається як виміряне значення. Тарифну вартість оцінюють тільки за повного коректного usage, відомої моделі, повної тарифної таблиці та стандартного service tier. Таку вартість позначають як estimate. Provider-reported cost зберігається окремо як фактичне значення.

Для демонстрації в [тесті агрегації](solution/tests/pricing.test.ts) порівняйте відповіді з `total_tokens` і без нього. В другому випадку звіт зберігає обидва лічильники токенів і відомі показники кешу. Якщо один із двох викликів пропустив поле, сума за цим полем недоступна. В [тесті клієнта](solution/tests/observed-draft-generator.test.ts) перевірте, що за `input_tokens_details: null` валідна чернетка отримує `passed`, а вартість від провайдера зберігається.

## Команди еталона

```powershell
corepack yarn test:lesson11:openrouter:solution
corepack yarn eval:lesson11:openrouter:solution
corepack yarn check:lesson11:openrouter:solution
```

Успадкований Report Workflow переводить локальні `[n]` кожного research brief в номери спільного списку джерел за URL після обрізання пробілів. Повторні URL зберігають один глобальний номер, а невалідний локальний індекс відхиляється до Writer. Форма `[n](url)` зберігає URL-посилання під час перенумерації. Ті самі нормалізовані briefs передаються Reviewer і на кожну revision; регресійний контракт покриває [тест Lesson 08](../lesson-08-multi-agent-workflow-openrouter/solution/tests/report-workflow.test.ts).

## Демонстрація міток цитування Agent Loop

Покажіть один запрограмований виклик `AgentLoop.run()` з двома викликами `search_course_knowledge`, що повертають різні фрагменти. Перший отримує `[C1]`, другий – `[C2]`; повтор першої пари джерело/фрагмент зберігає `[C1]`. Окремий або паралельний запуск починає власну нумерацію з `[C1]`. Поясніть, що цей контекст діє лише в межах одного запуску, а `ReportWorkflow` окремо нумерує посилання на спільний список як `[n]`.

Регресійне очікування охоплює різні фрагменти в одному запуску, сталу мітку для повторної пари та незалежну нумерацію паралельних запусків.

Успадкований Report Workflow eval зберігає шість поведінкових сценаріїв: схвалення одразу, після однієї та двох revisions, зупинку після третього `revise`, помилку Reviewer та невалідне рішення Reviewer. Основний набір із шести сценаріїв має щонайменше п’ять різних непорожніх тем після обрізання крайніх пробілів. Вимога про різноманітність тем стосується стандартного набору; перевірка одного окремого кейсу не замінює повний eval. Тема з `case.topic` передається до кожного фактичного виклику Worker, а результат повертає її обрізаний варіант як `result.topic`.

Успішний кейс звіряє фактичні спроби Worker, повні чернетки та фінальний відрендерений текст із незалежним очікуваним значенням. `inputTokens`, `outputTokens` і `totalTokens` мають бути цілими невід’ємними числами. Кожне поле окремо дорівнює сумі usage двох Researcher і реально виконаних викликів Writer та Reviewer; `totalTokens` додатково дорівнює сумі input та output. Невикористаний хвостовий draft не рахується.

Кейс відхиляє правильний total із неправильним поділом input/output, узгоджену завищену трійку або пропущений Reviewer usage. Error cases перевіряють спостережені виклики та помилку без вигаданих метрик успішного звіту. Recorded fixtures підтверджують локальний контракт, а не live-поведінку провайдера.
