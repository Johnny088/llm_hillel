# Lesson 07 OpenRouter – керований Agent Loop

## Мета, цінність та опис проєкту

### 🎯 Мета проєкту

Побудувати обмежений цикл model → action → observation → model поверх готової Lesson 06 основи.

### 💎 Практична цінність застосунку

HTTP endpoint відповідає на загальне запитання без інструмента або шукає факти курсу через перевірений tool. Результат пошуку повертається моделі як observation, тож остаточна відповідь може спиратися на локальні матеріали.

### ⚙️ Що робить застосунок

POST /api/agent/loop приймає JSON із непорожнім полем message. Цикл дозволяє максимум п'ять ходів моделі, перевіряє назву та аргументи кожного інструмента перед виконанням і повертає текст, stop reason, лічильники, tool artifacts і safe trace. Trace не містить prompt чи reasoning тексту.

Приклад запиту: { "message": "Поясни, як працює цикл агента" }.

Успішна HTTP відповідь має поля status, text, stopReason, metrics, artifacts і trace. Типові причини завершення: task_completed, max_steps, cancelled, repeated_tool_call, incomplete_response та model_error.

Локально перевірте завершену копію командами yarn verify:my:lesson07:openrouter, yarn eval:my:lesson07:openrouter і yarn check:my:lesson07:openrouter. Для flat teacher replay передайте dev як ціль generic completion checker.

Recorded Loop evaluator містить сім сценаріїв. Збережіть фактичні лічильники й підсумок свого запуску поруч із результатом перевірки; не вписуйте успішні числа до виконання команд.

checks:

yarn verify:lesson07:openrouter:scaffolding
yarn verify:my:lesson07:openrouter
yarn eval:my:lesson07:openrouter
yarn check:my:lesson07:openrouter
