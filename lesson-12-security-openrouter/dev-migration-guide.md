# Створення студентської копії та перевірка Lesson 12

## Мета, цінність та опис проєкту

### 🎯 Мета проєкту

Одноразово створити `my-dev/lesson-12-security-openrouter/` з канонічного starter Lesson 12, потім виконати security delta в цій копії.

### 💎 Практична цінність застосунку

Кандидатна копія успадковує завершений фундамент Lesson 11, а completion gate перевіряє саме студентські файли. Наявну роботу потрібно продовжувати без повторної ініціалізації.

### ⚙️ Що робить застосунок

Успадкований foundation містить Content Review та eval infrastructure. Після додавання 13 нових файлів Lesson 12 керує tool proposals, перевіряє permission і resource, затримує publish до approval та виконує offline eval.

## Робочий каталог

Усі команди нижче запускаються з кореня практичного репозиторію, де розташований `package.json`. Реалізація створюється в `my-dev/lesson-12-security-openrouter/`. Шляхи в [`roadmap-code-guide.md`](roadmap-code-guide.md) відносні до кореня цієї копії, наприклад `src/security.ts`.

## Створити кандидатну копію

```powershell
yarn student:init 12 openrouter
```

Команда створює копію з canonical starter і відмовляється перезаписувати наявний каталог. Вона не переносить зміни з іншої папки. Якщо роботу вже почато, пропустіть init і продовжуйте в наявній копії. Ініціалізація не звертається до провайдера й не потребує API-ключа.

## Completion і реалізація

На початку перевірте кандидатну копію:

```powershell
yarn student:check 12 openrouter
```

До реалізації перевірка має показати відсутні вимоги поточної теми. Це діагностика, а не завершення. Після роботи та сама команда перевіряє повноту `my-dev/lesson-12-security-openrouter/`.

Реалізуйте файли згідно з roadmap у `my-dev/lesson-12-security-openrouter/`. Не змінюйте canonical starter чи solution. Після завершення запустіть перевірки кандидатної копії:

```powershell
yarn student:test 12 openrouter
yarn student:eval 12 openrouter
yarn student:check 12 openrouter
yarn student:build 12 openrouter
```

`student:check` запускає candidate quality checks і completion gate. Успішна перевірка canonical solution або starter не підтверджує виконання власної роботи.

## Canonical checks та offline докази

З кореня репозиторію можна окремо перевірити канонічну основу й еталон:

```powershell
yarn check:lesson12:openrouter:starter
yarn check:lesson12:openrouter:solution
yarn verify:lesson12:openrouter:continuity
yarn build:lesson12:openrouter
yarn eval:lesson12:openrouter:solution:offline
```

Ці команди перевіряють canonical starter/solution або успадковану continuity. Вони не замінюють completion власного `my-dev/`. Offline eval використовує записані сценарії, не робить provider calls і не доводить live catalog, alias або ціну.

Completion report показує фактичні результати перевірок кандидатної копії, успадкованих eval, security eval і локальних HTTP сценаріїв. Читайте кількість пройдених, невдалих, todo та пропущених сценаріїв із актуального виводу, а не з попереднього запуску. HTTP health описує успадковані маршрути; Lesson 12 не додає до них security middleware.

Деталі кейсів наведені в [`evals/README.md`](evals/README.md), а ризики – в [`threat-model.md`](threat-model.md). Live OpenRouter є окремим opt-in сценарієм і не входить до завершення практики.

Викладацькі тимчасові копії створюються окремо від студентської `my-dev/`; не використовуйте для них наявні файли чи дані користувача.

## Перевірка перенесеного Content Review

Після перенесення `secure-content-review-agent.ts` перевірити `tests/security.test.ts` і `tests/security-evals.test.ts`. Заблокована тема не потрапляє до генератора. Після паузи й відновлення адреса в чернетці замінена на `[EMAIL REDACTED]`, зокрема в `interrupt.draft`.
