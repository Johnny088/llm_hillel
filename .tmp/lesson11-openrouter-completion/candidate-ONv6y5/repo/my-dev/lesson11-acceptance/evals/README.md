# Lesson 06 OpenRouter – evals

## Офлайн RAG refusal eval

Команди запускаються з кореня репозиторію, де лежить `package.json`:

```powershell
yarn eval:lesson06:openrouter:solution
```

Це режим RAG за замовчуванням. Він запускає п’ять cases через Retriever і `RagAssistant`, перевіряє `reason="no_relevant_context"`, точний refusal текст та `modelCallCount=0`, а потім друкує `Result: 5/5`. Eval створює stub Conversation Manager, який завершується помилкою, якщо його викликано. Тому цей replay не потребує ключа, мережі чи запиту до моделі.

## Успадковані eval режими

`evals/run.ts` зберігає попередні memory, extraction і MCP CLI можливості:

```powershell
yarn eval:lesson06:openrouter:solution --mode=memory
yarn eval:lesson06:openrouter:solution --mode=mcp
yarn eval:lesson06:openrouter:solution --mode=extraction
yarn eval:lesson06:openrouter:solution --mode=all
```

`--mode=all` зберігає Lesson 05 extraction і MCP checks, після них додає п’ять RAG refusal cases. Memory залишається окремим режимом, який можна запускати як `--mode=memory`. Зафіксуйте фактичні counts кожного режиму окремо; зелений recorded replay не доводить поточну роботу provider API.

## Окремі live сценарії

Extraction live mode та RAG live eval надсилають справжні запити OpenRouter і потребують кореневого `.env` з `OPENROUTER_API_KEY`:

```powershell
yarn eval:lesson06:openrouter:solution --mode=extraction --live
yarn eval:lesson06:openrouter:solution:live
```

Ці opt-in команди можуть витрачати баланс. Не запускайте їх як частину стандартного offline acceptance; звітуйте про live результат окремо від unit tests, recorded replay, локального HTTP та build.
