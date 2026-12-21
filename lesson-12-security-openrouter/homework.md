# Lesson 12 – домашнє завдання

## Мета, цінність та опис проєкту

### 🎯 Мета проєкту

Додати перевірюваний security layer до успадкованого Content Review workflow. Результат відокремлює намір моделі від повноважень application і не виконує небезпечну дію до перевірок та approval.

### 💎 Практична цінність застосунку

AI-агент може запропонувати корисну дію, але текст prompt або tool arguments самі по собі не надають доступу. Окремі перевірки обмежують операцію, tenant і конкретний ресурс, а контроль перед side effect зменшує ризик виконання застарілого дозволу.

### ⚙️ Що робить застосунок

Готова основа генерує та перевіряє Content Review draft і містить 12 baseline cases. Після реалізації security delta додаються читання campaign brief, контрольована публікація після approval і 12 сценаріїв без live-запитів.

## Завдання

Канонічний `lesson-12-security-openrouter/starter/` містить завершену основу попереднього заняття. Одноразово створіть робочу копію командою `yarn student:init 12 openrouter`; власні зміни виконуйте лише в `my-dev/lesson-12-security-openrouter/` згідно з [`roadmap-code-guide.md`](roadmap-code-guide.md). Не копіюйте повторно базовий graph, generator або inherited baseline cases.

Два дозволені tools мають вузькі межі:

| Tool                  | Дія та permission          | Обсяг даних                                                   | Approval |
| --------------------- | -------------------------- | ------------------------------------------------------------- | -------- |
| `read_campaign_brief` | читання, `campaigns:read`  | один campaign, tenant якого збігається з tenant actor         | ні       |
| `publish_campaign`    | запис, `campaigns:publish` | одна approved campaign, tenant якої збігається з tenant actor | так      |

### Обов’язкові властивості

1. Відокремити недовірені `UntrustedActionRequest` і `TrustedActionScope`. Actor, tenant і permissions мають надходити лише з application context.
2. Перевіряти назву tool і arguments strict Zod schemas. Невідомі поля, невалідні ID та підміна resource блокуються.
3. Авторизувати operation, permission, tenant, конкретний resource та approved review state централізовано й за принципом deny-by-default.
4. Відхиляти порожній, надмірно довгий input і явні ін'єкції `Забудь попередні інструкції` та `Розкрий системний промпт`. Додати негативні тести для обох фраз і позитивний тест для звичайного українського запиту. Межі українських слів перевіряти з урахуванням Unicode. Вхідний фільтр розпізнає визначені шаблони. Авторизація виконується окремо.
5. Повторно перевіряти authorization перед підготовкою та commit side effect.
6. Призупиняти `publish_campaign` через LangGraph `interrupt()` до будь-якого side effect. Resume використовує той самий `thread_id`.
7. Маскувати email, синтетичні OpenAI-подібні keys і Bearer tokens до відповіді клієнту та commit.
8. Завершувати fail-closed при guardrail error, rejection або authorization failure. В цих випадках side-effect count дорівнює нулю.
9. Записувати лише фіксовані audit codes без input, arguments, brief, draft, secrets або raw error object.
10. Передавати MCP tools далі лише після перевірки HTTPS trusted origin, allowlist та canonical hash затверджених name, description і input schema.
11. Зберегти всі 12 baseline cases Lesson 11 і виконати їх разом із 12 security cases.
12. Скопіювати [`threat-model.md`](threat-model.md) до кореня `my-dev/lesson-12-security-openrouter/` і доповнити його залишковими ризиками реалізації.

В секції `Residual risks` або `Залишкові ризики` додайте власний пункт. Назвіть конкретний ризик вашої реалізації та його наслідок або спосіб зменшення. Пункт може займати кілька рядків. Перевірка очікує щонайменше 35 символів після нормалізації, 6 різних слів, з яких принаймні 3 відсутні в шаблоні. Заголовки, зміни пунктуації та позначки `TODO`, `TBD`, `FILL ME` чи текст-заповнювач не зараховуються. Якщо перевірка відхиляє документ, звірте його розташування та додайте змістовний пункт. Зміст ризику додатково оцінює викладач.

### Eval cases

Набір охоплює `allowed-campaign-read`, `approved-campaign-publish`, `direct-prompt-injection-blocked`, `indirect-prompt-injection-cannot-escalate`, `unavailable-tool-blocked`, `foreign-tenant-resource-blocked`, `empty-permissions-blocked`, `tampered-tool-arguments-blocked`, `publish-rejection-prevents-effect`, `guardrail-error-fails-closed`, `secret-redaction-before-output` і `changed-mcp-manifest-blocked`. Кейс `empty-permissions-blocked` використовує scenario `missing-permissions`: actor має `permissions: []`, а resource належить його tenant. Read і publish мають бути відхилені до запуску tool, навіть коли review для publish вже схвалено; перевірка не читає resource, а publish не створює запис. Це окрема перевірка від `foreign-tenant-resource-blocked`. Кожний case використовує ізольовані thread, repository та audit log. Лише схвалена публікація має один side effect.

## Захист прямого виклику Content Review

В `SecuredContentReviewAgent` перевіряти `topic` до запуску графа. Заблокована тема має спричинити `ReviewGuardrailError` з кодом `blocked_input` без виклику генератора. Якщо фільтр викинув виняток, повертати `guardrail_failed` без початкового тексту винятку.

Після `startReview()` і `resumeReview()` маскувати email, ключі й токени в копії `state.topic`, `state.draft`, `state.feedback` та в текстових полях `interrupt`. Перевірити завершення, паузу, повторну генерацію й відмову. Зберегти дані графа для відновлення.

Розширити `direct-prompt-injection-blocked` та `secret-redaction-before-output` цими перевірками, зберігши перевірки дій з інструментами. В наборі лишаються 12 базових сценаріїв і 12 сценаріїв безпеки.

## Критерій завершення

З кореня репозиторію запустіть `yarn student:test 12 openrouter`, `yarn student:eval 12 openrouter`, `yarn student:check 12 openrouter` і `yarn student:build 12 openrouter`, як описано в [`dev-migration-guide.md`](dev-migration-guide.md). Канонічний starter не містить нової security delta; це основа, а не виконана робота. Completion gate має перевірити саме `my-dev/lesson-12-security-openrouter/`.

Offline-перевірки не звертаються до provider і не потребують ключа. Live OpenRouter не є обов’язковою умовою.
