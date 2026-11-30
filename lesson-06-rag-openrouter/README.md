# Lesson 06 OpenRouter – RAG із перевірюваними джерелами

Готовий застосунок приймає запит до `POST /api/agent/rag`, шукає відповідні фрагменти в наданому індексі й повертає повні цитовані блоки. Citation label лише вказує на retrieved chunk; grounding guard приймає блок, тільки коли його повний текст збігається з текстом власного chunk, з нормалізацією пробілів і кінцевої пунктуації. Якщо релевантного фрагмента немає, код відмовляє до виклику мовної моделі.

## Запустити офлайн-перевірку

Команди виконуються з кореня клонованого репозиторію, де розташований `package.json`. Цей сценарій не потребує `.env` або запиту до OpenRouter:

```powershell
yarn eval:lesson06:openrouter:solution
```

Runner перевіряє наданий synthetic index і recorded RAG cases. Успішний результат містить `Result: 5/5`; він підтверджує локальну deterministic поведінку, але не доступність провайдера.

## Як виконати запит до API

Для локального HTTP-сценарію потрібні залежності та кореневий `.env` з `OPENROUTER_API_KEY`:

```powershell
yarn install --immutable
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
yarn dev:lesson06:openrouter:solution
```

Сервер працює до `Ctrl+C`. В іншому вікні PowerShell надішліть синтетичне питання до `http://localhost:3000/api/agent/rag`. API не має графічного інтерфейсу. Переконайтеся, що `status="success"`, а кожен цитований блок містить повний текст власного chunk і metadata використаних джерел. Citation label сама не підтверджує текст; наприклад, `21:00 [C1]` має бути відхилено, коли chunk містить `18:30`. Такий POST виконує справжній OpenRouter запит і може витрачати баланс.

## Що вже готове та що додає Lesson 06

Starter фізично успадковує 66 відстежуваних файлів з `lesson-05-memory-openrouter/solution/`. Відносні шляхи збігаються, вміст усіх успадкованих файлів побайтно однаковий, крім `starter/README.md`, який пояснює нове завдання. Імпортів із попереднього заняття немає. Успадковані document, function-calling, MCP research, conversation і memory можливості вже працюють.

Студент створює RAG-код і його перевірки окремими кроками. Наданий `data/prepared-index.ts` містить шість підготовлених чанків і відповідний навчальний query encoder; ingestion та побудова embeddings не входять до роботи. Retrieval використовує косинусну схожість, `SIMILARITY_THRESHOLD = 0.65` і `TOP_K = 3`. Поріг підібрано для цього індексу, тому його не слід вважати універсальним.

## Варіанти роботи

| Варіант                           | Для чого призначений                                                                      |
| --------------------------------- | ----------------------------------------------------------------------------------------- |
| `starter`                         | Побайтова основа Lesson 05 з одним README-винятком; новий RAG шар створюється за roadmap. |
| `solution`                        | Завершена реалізація для офлайн-перевірки та окремого локального API запуску.             |
| `my-dev/lesson-06-rag-openrouter` | Власна копія starter, яку змінюють під час виконання роботи.                              |

## Перевірки

З кореня репозиторію перевірте фізичну спадковість canonical starter:

```powershell
yarn verify:lesson06:openrouter:scaffolding
```

Після завершення власного candidate виконайте student completion gate:

```powershell
yarn verify:my:lesson06:openrouter
yarn check:my:lesson06:openrouter
```

Готове рішення перевіряється офлайн-командами:

```powershell
yarn test:lesson06:openrouter:solution
yarn eval:lesson06:openrouter:solution
yarn build:lesson06:openrouter:solution
```

Окремий live eval доступний лише як opt-in команда та потребує ключ OpenRouter:

```powershell
yarn eval:lesson06:openrouter:solution:live
```

Recorded results, unit-тести й build не доводять live-provider поведінку.

## Детальні інструкції

- [Студентський маршрут](./student-guide.md)
- [Опис starter](./starter-code-guide.md)
- [Покрокова реалізація](./roadmap-code-guide.md)
- [Підготовка студентської копії](./dev-migration-guide.md)
- [Домашнє завдання](./homework.md)
- [Готове рішення](./solution/README.md)
