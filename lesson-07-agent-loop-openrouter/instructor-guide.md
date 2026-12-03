# Lesson 07 OpenRouter – маршрут викладача

## Мета, цінність і поведінка застосунку

### 🎯 Мета проєкту

Зробити цикл агента явним і обмеженим: модель пропонує дію, програма перевіряє її, виконує tool і вирішує, чи продовжувати.

### 💎 Практична цінність застосунку

Учень бачить бюджет кроків, stop reason і контроль програми над side effects.

### ⚙️ Що робить застосунок

`POST /api/agent/loop` викликає `src/services/agent-loop.ts`, який обмежує turns, валідує дії та маршрутизує до course-knowledge search.

## Послідовність live coding

1. Відкрийте `src/schemas/agent-request.ts`, `src/tools/course-knowledge.ts` і `src/services/agent-loop.ts`. Простежте один синтетичний запит до першого рішення моделі.
2. Зафіксуйте scripted sequence: `search` із валідним query, observation від локального tool, потім final answer. Запитайте, яка частина циклу гарантує зупинку.
3. Перевірте недопустиму action, відсутнє поле та вичерпаний max steps в `tests/agent-loop.test.ts`; HTTP boundary окремо покриває `tests/agent-loop-app.test.ts`.
4. Звірте evaluation cases в `evals/cases.ts`; fixture runner не робить live-запит.

## Контрольні точки з відповідями

- На першому turn модель може запропонувати search, але tool запускається тільки після schema та allowlist validation.
- Валідний scripted шлях має observation після tool і фінальну відповідь; invalid tool call закінчується контрольованим stop reason без виконання.
- При досягненні ліміту цикл завершується `max_steps`/еквівалентним визначеним stop reason; нескінченного повтору немає.
- Usage рахується з фактичних model responses. Tool observation не є новим usage від провайдера.

## Команди еталона

```powershell
corepack yarn test:lesson07:openrouter:solution
corepack yarn eval:lesson07:openrouter:solution:agent-loop
corepack yarn check:lesson07:openrouter:solution
```

## Демонстрація міток цитування Agent Loop

Покажіть один запрограмований виклик `AgentLoop.run()` з двома викликами `search_course_knowledge`, що повертають різні фрагменти. Перший отримує `[C1]`, другий – `[C2]`; повтор першої пари джерело/фрагмент зберігає `[C1]`. Окремий або паралельний запуск починає власну нумерацію з `[C1]`. Поясніть, що цей контекст діє лише в межах одного запуску, а `ReportWorkflow` окремо нумерує посилання на спільний список як `[n]`.

Регресійне очікування охоплює різні фрагменти в одному запуску, сталу мітку для повторної пари та незалежну нумерацію паралельних запусків.
