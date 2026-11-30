# Lesson 06 – RAG-асистент на OpenRouter

Цей проєкт додає пошук у підготовленому індексі та відповіді з citations до успадкованого локального Lesson 05 Conversation Manager.

## Мета

Отримати grounded-відповідь із релевантного контексту або контрольовану відмову, якщо достатніх фрагментів немає.

## Що реалізовано

- `POST /api/agent/rag` приймає запит і повертає відповідь, citations та коротку retrieval summary.
- Retriever використовує query encoder підготовленого навчального індексу, cosine similarity, threshold `0.65` і `TOP_K = 3`.
- Якщо збігів немає, код повертає `no_relevant_context` без виклику Conversation Manager.
- Для знайденого контексту модель отримує JSON із питанням і дозволеними chunks; citations перевіряються перед поверненням відповіді.
- Якщо модель повідомляє про недостатність контексту, результат позначається `insufficient_context`.

## Локальний запуск і перевірка

Перевірки використовують наданий детермінований індекс і не потребують provider credentials:

```powershell
yarn verify:my:lesson06:openrouter
yarn check:my:lesson06:openrouter
```

Перша команда запускає completion gate саме для candidate. Друга додає перевірки форматування, lint, TypeScript і повторює completion gate. Перегляньте підсумкові active, failed, todo і skipped counts.

## Межі прикладу

Індекс і threshold підібрані для навчального сценарію, не для production-навантаження. Offline тести не підтверджують доступність моделі або live-provider поведінку. Ingestion і зовнішня vector database не входять до реалізації.

## Матеріали

- [README практичного заняття](../../lesson-06-rag-openrouter/README.md)
- [Гайд підготовки робочої папки](../../lesson-06-rag-openrouter/dev-migration-guide.md)
- [Покроковий roadmap реалізації](../../lesson-06-rag-openrouter/roadmap-code-guide.md)
