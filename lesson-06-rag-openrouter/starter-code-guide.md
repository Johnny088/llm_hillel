# Lesson 06 OpenRouter – що містить starter

## Мета, цінність та опис проєкту

### 🎯 Мета проєкту

Додати до готового застосунку окремий RAG-шлях. Система знаходить фрагменти в підготовленому індексі, передає їх до Conversation Manager та приймає лише повний текст власного цитованого chunk. Citation label вказує на джерело, але сама не доводить твердження.

### 💎 Практична цінність застосунку

Пошук із джерелами допомагає відрізнити відповідь, підтверджену матеріалами, від відповіді без опори на них. Наприклад, питання про правила роботи відповідається лише тоді, коли індекс містить відповідний фрагмент. За порожнього результату застосунок відмовляє до генерації.

### ⚙️ Що робить застосунок

На старті канонічний starter уже містить поведінку Lesson 05 OpenRouter. В ньому немає нової RAG schema, retrieval service, індексу, route або RAG тестів. Студент створює цю дельту в окремій `my-dev/` копії. Завершений результат шукає чанки через навчальний query encoder, застосовує cosine similarity, поріг і top-k, а потім або повертає code-level refusal, або виконує grounded turn.

## Канонічна основа

Джерело – Git-відстежуваний `lesson-05-memory-openrouter/solution/`. Канонічний `lesson-06-rag-openrouter/starter/` має рівно 65 відстежуваних шляхів. Їхні відносні шляхи та байти збігаються з джерелом, крім `starter/README.md`, який описує поточне заняття. `starter/evals/README.md` і `starter/final-project-ideas.md` залишаються точними копіями попереднього заняття.

Поточний перехід є **фізичним успадкуванням**. Модулі Lesson 05 копіюються в student candidate як локальний код. Імпорт із попереднього `solution/` або готового Lesson 06 коду не є частиною архітектури.

## Що готове до початку

В starter уже працюють успадковані document routes, function calling, MCP research, conversation routes, memory, конфігурація, runtime та попередні тести/evals. Код Lesson 06 додається окремо до власної копії. Готовий індекс розташовано поза starter в `lesson-06-rag-openrouter/data/prepared-index.ts`; його потрібно скопіювати в candidate за roadmap. Індекс містить шість чанків та matching deterministic query encoder.

## Нова навчальна дельта

Roadmap окремими перевірюваними кроками створює RAG request schema, query/index types, cosine similarity, Retriever, code-level refusal і `RagAssistant`; потім підключає route та runtime до успадкованого Conversation Manager. Grounded message серіалізує `RETRIEVED_CONTEXT_JSON` і `QUESTION_JSON`. Кожен прийнятий блок має відтворити повний текст власного chunk, крім пробілів і кінцевої пунктуації; guard відхиляє невідому citation та неправильний або додатковий текст до HTTP-відповіді й локального запису history. Metadata повертає `label`, `source`, `chunkId` і `score`.

Порожній retrieval результат повертає `reason="no_relevant_context"` і `modelCallCount=0`, не викликаючи Conversation Manager і не змінюючи conversation state. Точний refusal текст, повернутий моделлю через недостатній контекст, є окремим `insufficient_context` результатом із фактичним лічильником model calls. В grounded turn long-term facts та user-fact tool вимкнені.

## Як перевірити основу й завершення

Команди виконуються з кореня репозиторію, де лежить `package.json`:

```powershell
yarn test:lesson05:openrouter:solution
yarn eval:lesson05:openrouter:solution
```

Ці перевірки підтверджують успадковану основу без live запиту. Завершення власного candidate підтверджують `yarn verify:my:lesson06:openrouter` та `yarn check:my:lesson06:openrouter` після проходження roadmap. Див. [практичний roadmap](./roadmap-code-guide.md) для точних файлів, кроків і очікуваних результатів.
