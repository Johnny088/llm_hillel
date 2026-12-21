# Lesson 11 – solution

Готова solution запускає eval поверх успадкованого Content Review workflow. Offline режим використовує fixtures і не потребує provider key. Він повертає окремі fast/main звіти для того самого dataset та rubric.

## Offline результат

```bash
yarn test:lesson11:openrouter:solution
yarn eval:lesson11:openrouter:solution:offline
```

Історичний offline звіт попередньої версії dataset мав fingerprint `40b2f7969da53429`; тоді обидва профілі показали 12/12 `passed`, 0 `failed` і 0 `errored`. Usage та cost без live-відповіді позначалися `unavailable`.

Поточний dataset fingerprint: `63b185f2435dfba2`. Він ідентифікує набір кейсів після розділення offline та live очікувань і сам по собі не є доказом provider behavior.

Успіх означає, що всі offline cases мають очікувані statuses, обидва звіти посилаються на той самий fingerprint, а фактичні профілі моделі й маршрутизації відображені окремо. Offline fixture не є live-provider proof; usage, cache observations і cost без live-відповідей лишаються `unavailable`.

Режим оцінювання задається явно. Кейс `retry-limit-generic-course-promo` зберігає точне offline очікування двох невдалих спроб із `retry_limit_reached`. Лише live expectation цього кейсу допускає схвалення з першої або другої спроби за наявності знижки й назви TypeStart; невдалий retry limit, інший бренд або зайві виклики не проходять. Інші 11 cases використовують чинні очікування. Це не змінює dataset із 12 cases, threshold 70% або offline fixtures.

## Що демонструє solution

`ContentReviewEvalAdapter` викликає готовий service Lesson 10. Deterministic graders спершу перевіряють outcome, attempts та текстові умови. Judge виконується лише для rubric-case після успішної перевірки й приймає структуровану відповідь, що проходить runtime-валідацію.

Спостереження окремо охоплюють agent і judge: requested/resolved model, latency, usage, cache та cost за наявності доказів. Кешові поля незалежні. 120 input і 20 cache-read токенів дають hit rate `20 / 120`, навіть якщо cache-write відсутній або `null`. Тоді невідомим лишається тільки write-вимір. Явний нуль зберігається як виміряне значення. Різні fast/main `prompt_cache_key` ізолюють маршрутизаційні профілі. Cache hit лишається спостереженням без гарантії. Порівняння допускає той самий або різні aliases. Вирішальними є фактичні model/routing parameters та однакові dataset і rubric.

В текстовому звіті `tokens=partial` означає, що відома лише частина лічильників. Наприклад, без `total_tokens` звіт показує отримані вхідні й вихідні токени. За `input_tokens_details: null` оцінювання триває, а дані про кеш позначаються як `unavailable`.

## Optional live-перевірка

Live eval та demo запускаються окремими командами й потребують налаштування OpenRouter credentials. Вони надсилають синтетичні теми, можуть мати ненульову вартість і можуть залежати від актуальної відповіді провайдера. Перед запуском перевірити бюджет. Live результат фіксується лише після фактичного запиту; offline replay не називається live.

```bash
yarn verify:lesson11:openrouter:catalog
yarn demo:lesson11:openrouter:solution
yarn eval:lesson11:openrouter:solution:live
```

Повні кроки й узгоджені code payloads наведені в [roadmap](../roadmap-code-guide.md). Порівняння локальних eval runs описане в [evals README](../evals/README.md).
