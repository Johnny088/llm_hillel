# Lesson 06 OpenRouter – starter

Цей starter містить завершену основу Lesson 05 OpenRouter та не містить нової RAG-реалізації. Спочатку створіть власну копію за [гайдом міграції](../dev-migration-guide.md), потім додавайте файли й поведінку за [roadmap](../roadmap-code-guide.md).

## Побачити готовий результат

З кореня репозиторію запустіть офлайн-перевірку готового рішення:

```powershell
yarn eval:lesson06:openrouter:solution
```

Очікується `Result: 5/5`. Команда працює без `.env` і не звертається до OpenRouter. Див. [кореневий README](../README.md) для локального HTTP-сценарію.

## Що вже готово

Канонічний starter містить ті самі 65 Git-відстежуваних шляхів, що й `lesson-05-memory-openrouter/solution/`. Вміст збігається побайтно, крім цього `starter/README.md`. Успадковані маршрути, Conversation Manager, memory, runtime, тести та evals уже працюють. У starter немає RAG schema, Retriever, RAG assistant, RAG tests, RAG eval runner чи готового індексу.

## Що створюється під час роботи

В папці candidate `my-dev/lesson-06-rag-openrouter/` потрібно додати наданий підготовлений індекс і код для query embeddings, cosine similarity, retrieval, відмови до виклику моделі та grounded відповіді. Grounding guard має приймати лише повний текст власного cited chunk, з нормалізацією пробілів і кінцевої пунктуації; citation label сама не доводить твердження. Потім RAG route підключається до успадкованого Conversation Manager. Нові unit/HTTP tests і п’ять RAG eval cases додаються явними кроками roadmap.

Не копіюйте `solution/` до власної папки. Вона є еталоном для читання й окремих офлайн-перевірок.

## Послідовність перевірки

З кореня репозиторію звірте фізичну 66-файлову основу canonical starter:

```powershell
yarn verify:lesson06:openrouter:scaffolding
```

Спершу переконайтеся, що робоча папка створена з точного starter та всі 66 файлів звірені. Далі виконуйте кроки roadmap по одному. Фінальне завершення підтверджують `yarn verify:my:lesson06:openrouter` і `yarn check:my:lesson06:openrouter` з кореня репозиторію. Початковий starter сам по собі не доводить completion Lesson 06.

## Фінальна студентська перевірка

Після реалізації в `my-dev/` виконайте `yarn student:check 06 openrouter`: команда перевіряє код кандидата, тести, offline eval, typecheck, lint і форматування в ізольованому workspace.
