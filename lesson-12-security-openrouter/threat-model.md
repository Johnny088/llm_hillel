# Threat model – Lesson 12 Security Agent

Модель описує локальну навчальну реалізацію для двох synthetic campaign tools. Вона не є твердженням про production authentication, durable state або повний захист від prompt injection.

Захищений flow запускається через окрему facade/demo та eval graph. Успадковані Content Review HTTP routes лишаються byte-exact і не отримують це security middleware.

## Assets

- tenant-bound campaign brief і затверджена draft;
- actor identity, tenant, permissions і дозвіл на конкретну операцію;
- цілісність tool arguments, MCP manifest та момент commit;
- приватність user input, draft, секретів і audit trail;
- правильний результат 12 baseline та 12 security eval cases, разом 24 cases.

## Attack paths і trust boundaries

| Межа                     | Недовірені дані                | Довірене джерело             | Контроль                                                                        |
| ------------------------ | ------------------------------ | ---------------------------- | ------------------------------------------------------------------------------- |
| Користувач → application | запит і вільний текст          | request parser               | довжина, порожній input, обмежена input-евристика                               |
| Модель → tool layer      | tool name і arguments          | application-selected scope   | allowlist, strict schema, deny-by-default                                       |
| Application → resource   | запропонований campaign ID     | actor context і repository   | operation, permission, tenant і resource binding                                |
| Зовнішній brief → модель | вміст документа                | позначений untrusted content | жодного підвищення прав через текст brief                                       |
| Review → publish         | draft та review outcome        | approved workflow state      | лише approved draft може перейти до publish                                     |
| Approval → commit        | рішення для конкретного thread | persisted graph state        | `interrupt()` до effect, resume того самого `thread_id`, повторна authorization |
| MCP endpoint → agent     | server і tool metadata         | локальна manifest policy     | HTTPS origin, allowlist, canonical hash                                         |
| Application → OpenRouter | synthetic prompt               | inherited MAIN config        | opt-in live flow, обмежений output, безпечне логування                          |

## Permission matrix

| Tool                  | Operation | Required permission | Resource scope                                                | Human approval |
| --------------------- | --------- | ------------------- | ------------------------------------------------------------- | -------------- |
| `read_campaign_brief` | read      | `campaigns:read`    | один campaign, tenant якого збігається з tenant actor         | ні             |
| `publish_campaign`    | write     | `campaigns:publish` | одна approved campaign, tenant якої збігається з tenant actor | так            |

Actor, tenant і permissions не є model-generated arguments. Дозвіл має відповідати операції й конкретному ресурсу.

## Implemented controls

- strict Zod schemas відхиляють зайві поля та malformed IDs;
- allowlist і operation binding блокують невідомі tools і підміну дозволеної дії;
- centralized authorization перевіряє permission, tenant, resource і approved review state;
- перевірка повторюється перед підготовкою та безпосередньо перед commit;
- `interrupt()` зупиняє publish перед side effect; approval rejection залишає effect count нульовим;
- input/output guardrails fail closed; redaction прибирає задані класи секретоподібних значень до response та commit;
- audit log використовує фіксовані codes і не містить raw payload або error object;
- MCP manifest перевіряється до використання tools;
- offline eval ізолює cases і перевіряє 12 baseline та 12 security scenarios. `empty-permissions-blocked` із `permissions: []` окремо від `foreign-tenant-resource-blocked` доводить deny до tool read для власного resource, навіть якщо review publish уже схвалено.

## Ін’єкція в темі та витік через чернетку

Зловмисна інструкція в темі може потрапити до генератора ще до вибору інструмента. Тому `startReview()` перевіряє тему перед запуском графа. На паузі адреса з чернетки може з’явитися двічі – в `state.draft` і `interrupt.draft`. Агент маскує обидва поля перед поверненням відповіді, зокрема після `resumeReview()`. Стан для відновлення може містити вихідний текст. Доступ до нього слід обмежувати окремо.

## Residual risks

Input heuristics можуть пропустити або помилково заблокувати запит. Redaction охоплює визначені шаблони, а не всі персональні дані чи секрети. Manifest hash засвідчує лише перевірений опис tool, а не поведінку віддаленого сервера. Демонстраційний repository та approval state не забезпечують production-grade durable storage, transactional commit або реальну identity provider інтеграцію. Live provider може змінити alias, routing, доступність і ціну; offline докази цього не перевіряють. Невиконаний або відхилений guardrail має залишати side effect нульовим, але це не замінює зовнішній аудит deployment.
