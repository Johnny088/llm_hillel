# Lesson 11 – домашнє завдання (OpenRouter)

Студентська робоча копія – `my-dev/lesson-11-evals-observability-openrouter/`, створена з canonical starter. Готовий Content Review workflow успадкований із Lesson 10 OpenRouter. Graph, service, routes, generator і model resolver не копіюються й не реалізуються повторно. Canonical `starter/` слугує джерелом для читання й не є місцем студентських змін.

## Що потрібно реалізувати

Додати новий eval-шар із таких частин:

1. Створити dataset із 12 runtime-валідованими cases та унікальними ID. Чотири cases мають містити rubric, два – негативні Human-in-the-loop сценарії; той самий dataset fingerprint використовувати для обох профілів.
2. Через adapter викликати справжній успадкований service та покрити approved, retry, rejected і retry-limit outcomes зі start/resume.
3. Додати deterministic graders для outcome, attempts, ключових/заборонених фрагментів та обмежень викликів.
4. Викликати judge лише для rubric-cases після успішного deterministic grade. Перевіряти Structured Output і Zod; для judge використовувати фіксований `provider.sort=price` і `prompt_cache_key=lesson-11-judge-v1`.
5. Розділяти якісну невідповідність (`failed`) і технічний збій (`errored`).
6. Окремо збирати agent/judge latency, usage і cache metrics. Зберігати кожне відоме поле незалежно від сусідніх. За 120 input-токенів і 20 cache-read токенів hit rate дорівнює `20 / 120`, навіть коли cache-write відсутній або дорівнює `null`. Тоді значення `cacheWriteTokens` має бути `unavailable`. Явний нуль лишається виміряним нулем. Provider-reported cost зберігати як фактичне значення. Оцінка за тарифом дозволена лише за повного коректного usage, повної тарифної таблиці, відомої моделі та стандартного service tier. Позначати її як estimate. За недостатніх доказів cost має значення `unavailable`.

   Перевірити два випадки. Без `total_tokens` зберегти відомі вхідні й вихідні токени та показники кешу. За `input_tokens_details: null` зберегти лічильники токенів і завершити оцінювання відповіді без помилки читання кешу. Підсумовувати поле лише за наявності коректного значення в кожному очікуваному виклику.

7. Порівняти fast/main на тих самих dataset і rubric. Профілі можуть використовувати однакові або різні model aliases; в звіті мають бути фактичні requested/resolved model, `provider.sort`, boolean наявності cache key та повний SHA-256 fingerprint кожного непорожнього ключа в таблиці й routing text. Самі значення ключів не виводити; відсутній чи порожній ключ показувати як `unavailable`. OpenRouter `provider.sort` задає профільний routing priority, а різні `prompt_cache_key` ізолюють профілі. Cache hit не гарантований.

Grader отримує режим оцінювання явно. Єдине optional поле `liveExpected` додається до `retry-limit-generic-course-promo` і використовує ту саму сувору схему, що й звичайне очікування. Offline expectation лишається незмінним і перевіряє дві невдалі спроби та `retry_limit_reached`. Live-очікування дозволяє схвалення з першої або другої спроби лише за наявності знижки та назви TypeStart; невдалий retry limit, інший бренд і зайві виклики мають провалити кейс. Для решти 11 cases використовуються чинні очікування. Збережіть набір із 12 cases і success-rate threshold 70%; offline fixtures з двома невдалими чернетками лишаються без змін.

## Критерій завершення

Одноразово створіть робочу копію, а потім додайте дельту Lesson 11 лише в ній:

```bash
yarn student:init 11 openrouter
```

Завершена студентська копія має пройти student completion gate, активні тести, offline eval та узгоджені перевірки якості. Canonical scaffolding verifier підтверджує стартовий шаблон, а не завершення роботи. PASS canonical solution або наявність origin metadata не замінює перевірку фактичного `my-dev/lesson-11-evals-observability-openrouter/`.

```bash
yarn student:test 11 openrouter
yarn student:eval 11 openrouter
yarn student:check 11 openrouter
```

Для окремої демонстрації результату 12 cases можна запустити portable offline runner:

```bash
node scripts/run-tsx-entrypoint.mjs lesson-11-evals-observability-openrouter/solution/evals/run-observability.ts --offline
```

Це демонстрація еталонного runner, а не додаткова умова здачі. Student-команди вище перевіряють власну копію.

Offline перевірка не звертається до мережі. Optional live перевірка запускається окремо, потребує OpenRouter credentials, надсилає синтетичні дані та може мати ненульову вартість. Вона не є обов'язковою умовою домашнього завдання.
