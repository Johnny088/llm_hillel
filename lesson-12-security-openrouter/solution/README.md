# Lesson 12 – еталон security layer

Solution містить 157 успадкованих файлів і 13-файлову security delta. Демонстрація використовує synthetic data та scripted generator.

## Перевірюваний результат

Команди запускаються з кореня репозиторію, де розташований `package.json`:

```powershell
yarn eval:lesson12:openrouter:solution:offline
yarn test:lesson12:openrouter:solution
```

Offline eval має показати `Baseline: 12/12 passed` і `Security: 12/12 passed`, разом 24/24 cases. Він не звертається до мережі, не робить model calls і перевіряє side effects лише локально. Scripted demo запускається окремо командою `yarn dev:lesson12:openrouter:solution` та завершується сам.

## Security flow

Модель передає недовірений proposal. Application context задає actor, tenant, permissions, дозволену операцію й ресурс. Strict schema та allowlist перевіряють намір, централізована policy повторно перевіряє доступ, а publish переривається до effect для approval. Після resume того самого `thread_id` система ще раз перевіряє право та output guardrail перед commit.

Повторна перевірка ресурсу використовує `AuthContext` snapshot, нормалізований при створенні графа; permissions не перечитуються з live IAM. Security facade застосовується до власного action flow й не встановлена як middleware на всі успадковані HTTP routes.

Негативні сценарії завершуються без side effect. Audit log містить лише fixed codes. MCP manifest допускається до використання після origin, allowlist і hash checks.

## Межа доказів

Solution є навчальним reference. Offline результат не доводить поточну доступність OpenRouter або ціну. Live запуск – окрема opt-in перевірка. In-memory repository, application authorization і approval state не заявляються як production authentication або durable transaction.

## Відповідь захищеного агента

`startReview()` відхиляє заблоковану тему до запуску графа з кодом `blocked_input`. Обидва методи, `startReview()` і `resumeReview()`, маскують чутливі дані в копії стану й запиті на погодження. Збій фільтра дає `guardrail_failed` без відкритого тексту чернетки або винятку.
