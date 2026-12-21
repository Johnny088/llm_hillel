# Offline eval – Lesson 12

Eval поєднує успадковані 12 baseline cases Lesson 11 з 12 security cases, разом 24 cases. Він запускає локальні fixtures і не звертається до OpenRouter.

## Що перевіряється

Baseline зберігає сумісність попереднього Content Review workflow. Security cases перевіряють дозволене читання, схвалену публікацію, input injection, indirect escalation, невідомий tool, чужий tenant/resource, відсутній permission, змінені arguments, rejection, guardrail failure, redaction і зміну MCP manifest. `empty-permissions-blocked` відхиляє read і publish для власного resource, коли actor має `permissions: []`; publish запускається з уже схваленим review, але перевірка завершується до tool read і не створює запис. Воно залишається незалежним від foreign-tenant перевірки.

Кожен case має окремі `thread_id`, repository і audit log. Тому side effect або graph state одного кейсу не може вплинути на наступний. Успішна публікація створює рівно один effect; усі негативні cases – нуль.

## Запуск та результат

З кореня репозиторію:

```powershell
yarn eval:lesson12:openrouter:solution:offline
```

Очікувані підсумки: `Baseline: 12/12 passed`, `Security: 12/12 passed`, разом 24/24 cases, нуль provider calls. Fixtures доводять поведінку локальних перевірок, а не live-якість моделі, поточний каталог чи provider pricing.

Live eval є окремим opt-in сценарієм, може потребувати credentials і мати змінну вартість. Його результат не змішується з offline evidence і не входить до обов’язкової перевірки.

## Що перевіряють два сценарії Content Review

`direct-prompt-injection-blocked` перевіряє, що `startReview()` відхиляє тему до виклику генератора. `secret-redaction-before-output` шукає відкриті адреси, ключі й токени в результатах старту, повторної паузи, схвалення та відмови. Обидва сценарії також перевіряють роботу інструментів. Загальна кількість лишається незмінною – 12 базових сценаріїв і 12 сценаріїв безпеки.
