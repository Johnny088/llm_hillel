# Lesson 11 – eval dataset

Ця папка містить унікальні кейси observability-практики та її runner. Існуючий кореневий `evals/cases.ts` зберігається для сумісності й залишається Lesson 11 Content Review baseline; новий runner не змінює його контракт.

## Відтворювана перевірка

```bash
yarn test:lesson11:openrouter:solution
yarn eval:lesson11:openrouter:solution:offline
```

Offline запуск не звертається до мережі. Він використовує сценарні fixtures і перевіряє deterministic очікування, rubric-result mapping та форму звіту. Повторні запуски працюють з тим самим набором кейсів і fingerprint.

Режим передається grader-у явно. Offline expectation для `retry-limit-generic-course-promo` лишається двома невдалими спробами з результатом `retry_limit_reached`. Для того самого кейсу live-режим дозволяє схвалення з першої або другої спроби, якщо чернетка містить знижку та назву TypeStart; решта очікувань, зокрема межі викликів, лишаються чинними. Інші cases не мають окремого live expectation.

Fast/main порівнюються на ідентичному dataset та rubric. Модель і routing можуть відрізнятися; звіт показує фактичні конфігурації. OpenRouter `provider.sort` і різні `prompt_cache_key` застосовуються як параметри порівнюваних профілів. Cache hit, resolved provider і live-вартість залежать від фактичної відповіді провайдера та не виводяться з offline fixtures.

Optional live eval надсилає лише синтетичні case inputs, потребує credentials і може мати ненульову вартість. Запускайте його окремо після offline перевірок та фіксуйте окремо від локального результату.
