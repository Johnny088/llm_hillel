# Lesson 12 – безпека AI Agent

Готове рішення додає контрольований виклик двох предметних tools до успадкованого Content Review: читання brief перевіряє tenant і permission, а публікація проходить схвалення людиною перед зміною стану. Offline eval запускає 12 baseline cases Lesson 11 і 12 security cases, разом 24, без provider calls.

## Швидкий запуск

Команди виконуються з кореня практичного репозиторію, де розташований `package.json`.

```powershell
yarn install --immutable
yarn eval:lesson12:openrouter:solution:offline
```

Успіх – `Baseline: 12/12 passed` і `Security: 12/12 passed`, разом 24/24 cases. Локальне scripted демо доступне командою:

```powershell
yarn dev:lesson12:openrouter:solution
```

Воно показує approval pause та результат контрольованого publish. Це скрипт, а не постійний сервер; процес завершується сам.

## Що додає практика

Фундамент успадковано з Lesson 11. Поточна security delta додає security graph, facade, demo, сценарії eval, запуск і перевірки. Студентська робота виконується в `my-dev/lesson-12-security-openrouter/`, створеній з canonical `starter/`. `solution/` містить готову реалізацію.

Proposal моделі вважається недовіреним наміром. Application context окремо задає actor, tenant, permissions, дозволену операцію та resource. Strict Zod schemas, централізована авторизація, output redaction, fail-closed guardrails та повторна перевірка перед side effect обмежують наслідки помилки моделі. Публікація зупиняється через LangGraph `interrupt()` і відновлюється в тому самому `thread_id` після рішення.

Security flow є окремою навчальною facade/demo та eval graph. Він не підключає security middleware до всіх успадкованих Content Review HTTP routes і не заявляє про production authentication.

## Захист чернетки

`SecuredContentReviewAgent` перевіряє тему перед запуском генератора. Після запуску та відновлення графа агент маскує чутливі дані в результаті й запиті на погодження. [Приклад перевірки чернетки](student-guide.md#як-перевірити-тему-й-чернетку) показує очікуваний результат на кожному етапі.

## Де працювати й що перевіряти

- [`starter/README.md`](starter/README.md) пояснює початковий стан і критерій завершення.
- [`solution/README.md`](solution/README.md) показує результат еталонного рішення.
- [`homework.md`](homework.md) містить вимоги до власної реалізації.
- [`threat-model.md`](threat-model.md) описує межі довіри та залишкові ризики.
- [`student-guide.md`](student-guide.md) дає коротку карту понять.
- [`starter-code-guide.md`](starter-code-guide.md) пояснює успадкований код.
- [`roadmap-code-guide.md`](roadmap-code-guide.md) проходить усі 13 файлів дельти з їхнім повним вмістом.
- [`dev-migration-guide.md`](dev-migration-guide.md) описує одноразове створення кандидатної копії в `my-dev/` і перевірку фактичної роботи.
- [`evals/README.md`](evals/README.md) пояснює offline докази; [`checkpoints/README.md`](checkpoints/README.md) – порядок виконання.

## Межі OpenRouter

Обов’язковий сценарій працює offline зі synthetic data і не потребує ключа. Live є окремим opt-in сценарієм: він надсилає синтетичні дані до OpenRouter, потребує `OPENROUTER_API_KEY` в локальному `./.env` та може витрачати кошти й quota. Ціни, доступність і resolved model змінюються; документація не фіксує старі каталогові ціни як поточний контракт.

Команда `yarn dev:lesson12:openrouter` запускає успадкований live RAG demo, а не security flow; вона необов’язкова й не входить до перевірок. Для локального security demo без provider call використовується `yarn dev:lesson12:openrouter:solution`.

Провайдерна конфігурація успадковується від MAIN flow попереднього OpenRouter заняття. Offline запуск не доводить live-доступність; навчальна реалізація не обіцяє production authentication чи durable approval storage.
