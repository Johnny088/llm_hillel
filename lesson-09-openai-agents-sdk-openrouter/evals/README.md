# Lesson 09 OpenRouter – evals

Eval suite розділяє deterministic offline перевірки, локальний HTTP smoke, public
catalog verification і живий provider response. Один тип доказу не замінює
інший.

## Shared dataset

`evaluate.ts` містить 6 offline eval-кейсів, які дзеркалять навчальний контракт Lesson 09:

1. `main-agent-stays-in-control`: запит довідки опрацьовується роутером без переходу до спеціаліста.
2. `controlled-handoff`: запит аналітичного звіту переходить до `report_specialist` і готує чернетку один раз.
3. `human-approval`: операція `publish_report` призупиняється до `approve()` і виконується лише після підтвердження.
4. `session-follow-up`: наступний turn у тій самій `MemorySession` отримує контекст попередньої розмови.
5. `input-guardrail`: запит із очевидним API key (`sk-*`, `OPENAI_API_KEY=`, `OPENROUTER_API_KEY=`) блокується до першого model call.
6. `safe-tracing-config`: `Runner` налаштовано з `traceIncludeSensitiveData: false`.

Відмову через `reject()` без виконання write-tool перевіряє активний unit-тест. Вона не додає сьомий eval case.

## Межі доказу

| Перевірка             | Команда                                          | Мережа      | Що доводить                                            |
| --------------------- | ------------------------------------------------ | ----------- | ------------------------------------------------------ |
| Starter tests         | `yarn test:lesson09:openrouter`                  | ні          | 2 active HTTP contracts і 6 canonical todo             |
| Starter offline eval  | `yarn eval:lesson09:openrouter`                  | ні          | безпечний tracing config і starter TODO контракт       |
| Solution tests        | `yarn test:lesson09:openrouter:solution`         | ні          | graph, approval, guardrails, memory, modelSettings     |
| Solution offline eval | `yarn eval:lesson09:openrouter:solution`         | ні          | 6/6 deterministic semantic cases                       |
| Continuity            | `yarn verify:lesson09:openrouter:continuity`     | ні          | Lesson 08 inheritance і OpenAI contract parity         |
| Local HTTP smoke      | `yarn smoke:lesson09:openrouter:sdk`             | ні          | server lifecycle та HTTP route integration зі stubs    |
| Catalog check         | `yarn eval:lesson09:openrouter:solution:catalog` | так, public | alias, pricing fields, capabilities, provider routing  |
| Live semantic eval    | `yarn eval:lesson09:openrouter:solution:live`    | так, paid   | реальна модель, handoff, approval, memory і metrics    |
| Live provider demo    | `yarn demo:lesson09:openrouter:solution`         | так, paid   | той самий provider flow через OpenRouter Responses API |

## Canonical starter

`yarn test:lesson09:openrouter` у незміненому starter має пройти з результатом:

```text
2 passed | 6 todo
```

Окремі gates:

```powershell
yarn verify:lesson09:openrouter:scaffolding
yarn verify:lesson09:openrouter
```

Перший є зеленим для canonical starter. Другий навмисно падає, доки залишаються `todo` або HTTP `501`.

## Offline eval

Offline run використовує `ScriptedReportModel` і `RecordedReportWorkflow`. Він не читає секрети, не виконує DNS requests і не витрачає provider credits.

Очікуваний solution результат:

```text
6/6 cases passed
```

## Catalog check

Public check читає OpenRouter Models API (`https://openrouter.ai/api/v1/models`).
Перевіряються canonical alias `~deepseek/deepseek-v4-flash-latest`, alias target (`deepseek/deepseek-v4-flash-0731`),
підтримка обов'язкових параметрів (`tools`, `tool_choice`, `max_completion_tokens`, `reasoning`, `response_format`, `structured_outputs`),
pricing fields, context length і Responses API routing (`providerData.provider.require_parameters`).

В запитах Chat Completions бюджет передається як `max_completion_tokens`. Каталог може оголошувати цю можливість назвою `max_completion_tokens` або legacy-назвою `max_tokens`; перевірка приймає обидва варіанти й відхиляє відсутність обох. Вимоги до інших параметрів залишаються строгими.

## Live evidence

Для live eval потрібні локальний `OPENROUTER_API_KEY` і доступний баланс.
Live-сценарій тестує delta OpenAI Agents SDK з реальною моделлю OpenRouter (DeepSeek V4 Flash), але використовує синтетичний `LiveSyntheticReportWorkflow`, щоб не витрачати ресурси на повторний веб-пошук чи виклики воркерів з Lesson 08.

Успішний run вимагає:

- реальний handoff від `report_router` до `report_specialist`;
- виконання `prepare_report` і виклик `publish_report` із зупинкою на human approval;
- resume run state після рішення `approved = true`;
- збереження та підтвердження контексту у `MemorySession` на follow-up turn;
- фактичне розв'язання canonical DeepSeek V4 Flash alias;
- відображення token usage, latency та вартості провайдера без розкриття ключів чи повних промптів.
