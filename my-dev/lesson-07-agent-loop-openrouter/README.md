# Lesson 07 OpenRouter – starter

Цей starter уже містить завершений застосунок Lesson 06 OpenRouter, включно з RAG маршрутом. Новий Agent Loop ще не доданий. Одноразово виконайте `yarn student:init 07 openrouter`, а нову тему реалізуйте лише в створеній копії `my-dev/lesson-07-agent-loop-openrouter/`.

## Що перевірити спочатку

Команди виконуються з кореня репозиторію, де розташований `package.json`. Canonical starter фізично походить із поточної Git-відстежуваної поверхні Lesson 06 solution: шляхи й байти збережені, а єдиний виняток для побайтового порівняння – цей `starter/README.md`. Scaffolding verifier обчислює фактичну кількість.

```powershell
yarn verify:lesson07:openrouter:scaffolding
yarn test:lesson06:openrouter:solution
yarn eval:lesson06:openrouter:solution
```

Перевірте, що команда scaffolding підтвердила успадковану основу, а попередні тести й evals завершилися без `todo` або `skip`. Ці перевірки не потребують мережі чи ключа OpenRouter.

## Що вже працює

Готові health та попередні document, function-calling, MCP, conversation, memory і RAG сценарії. Успадковані server/runtime, schemas, error handling, data fixtures, tests та eval runner уже працюють локально. Не створюйте їх повторно й не змінюйте їхню поведінку заради нового завдання.

## Що реалізувати

Додайте керований цикл для маршруту `POST /api/agent/loop`. Він має перевіряти запити й аргументи інструмента, передавати безпечну observation моделі, підтримувати визначені причини зупинки та зберігати попередню поведінку Lesson 06. Деталі файлів, точні вставки та порядок команд наведено в [roadmap](../roadmap-code-guide.md).

Після реалізації `search_course_knowledge` нумерує різні пари джерело/фрагмент `[C1]`, `[C2]` в межах одного запуску, повтор тієї самої пари зберігає її мітку, а нові й паралельні запуски мають окремі лічильники, що починаються з `[C1]`. Додайте ці випадки до регресійної перевірки циклу.

Не копіюйте `solution/` до власної папки. Читайте її після самостійної реалізації для звірки й окремої offline перевірки.

## Перевірити завершений candidate

Після проходження roadmap запустіть із кореня репозиторію:

```powershell
yarn verify:my:lesson07:openrouter
yarn check:my:lesson07:openrouter
```

Обидві команди перевіряють `my-dev/lesson-07-agent-loop-openrouter`. Канонічний starter навмисно не проходить completion gate, доки Agent Loop не реалізовано. Не використовуйте проходження starter scaffolding як доказ завершення роботи.

## Фінальна студентська перевірка

Після реалізації в `my-dev/` виконайте `yarn student:check 07 openrouter`: команда перевіряє код кандидата, тести, offline eval, typecheck, lint і форматування в ізольованому workspace.
