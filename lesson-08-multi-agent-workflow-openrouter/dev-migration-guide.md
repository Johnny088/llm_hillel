# Lesson 08 OpenRouter – підготовка студентської копії

## Мета, цінність та опис проєкту

### 🎯 Мета проєкту

Почати Report Workflow в окремій копії підготовленого Lesson 08 starter із готовим Agent Loop.

### 💎 Практична цінність застосунку

Копія дозволяє звіряти нову реалізацію зі стабільною основою, не перезаписуючи destination чи сторонні дані.

### ⚙️ Що робить застосунок

Candidate додає Researcher/Writer/Reviewer поведінку поверх starter; обов’язкового ручного переносу попереднього solution немає.

## Мета й межі

Student candidate починається з підготовленого канонічного lesson-08-multi-agent-workflow-openrouter/starter/ поточного заняття. Він уже містить потрібну попередню основу й README нового уроку. Студенту не потрібно вручну переносити чи ремонтувати попередній solution або запускати обов’язкову dev-міграцію.

Одноразово створіть кандидатну копію командою `yarn student:init 08 openrouter`. Вона готується з canonical starter у `my-dev/lesson-08-multi-agent-workflow-openrouter/` і відмовляється перезаписувати наявний destination. Ця студентська процедура не змінює спільний teacher `dev/`. Ізольований викладацький replay описаний окремо в приватному гайді.

**Тема:** Паралельні researchers, Writer, Reviewer і обмежені revisions.

## Створити копію

Команди виконуються з кореня клону репозиторію, де є `package.json`. Init запускається один раз. Якщо папка вже існує, робота продовжується в ній без перезапису.

```powershell
yarn student:init 08 openrouter
if ($LASTEXITCODE -ne 0) { throw 'Студентська копія не створена. Наявна робота не перезаписується.' }
```

CLI копіює підготовлений starter, не переносить секрети або runtime-дані та коригує зовнішні відносні Markdown-посилання для нового розташування.

## Звірити основу до першої зміни

Ця необов’язкова перевірка звіряє байти non-Markdown файлів. Markdown може відрізнятися після правильного перебазування посилань; це очікувана поведінка `student:init`.

```powershell
$repositoryRoot = (Get-Location).Path
$starterRoot = Join-Path $repositoryRoot 'lesson-08-multi-agent-workflow-openrouter/starter'
$copyRoot = (Resolve-Path -LiteralPath 'my-dev/lesson-08-multi-agent-workflow-openrouter').Path
$sourceFiles = @(Get-ChildItem -LiteralPath $starterRoot -Recurse -File | Where-Object Extension -ne '.md')
$copyFiles = @(Get-ChildItem -LiteralPath $copyRoot -Recurse -File | Where-Object Extension -ne '.md')
$sourceRelative = @($sourceFiles | ForEach-Object { $_.FullName.Substring($starterRoot.Length + 1) } | Sort-Object)
$copyRelative = @($copyFiles | ForEach-Object { $_.FullName.Substring($copyRoot.Length + 1) } | Sort-Object)
if (Compare-Object $sourceRelative $copyRelative) { throw 'Перелік non-Markdown файлів відрізняється від starter.' }
foreach ($relativePath in $sourceRelative) {
  $sourceHash = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $starterRoot $relativePath)).Hash
  $copyHash = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $copyRoot $relativePath)).Hash
  if ($sourceHash -ne $copyHash) { throw "Відрізняється файл: $relativePath" }
}
Write-Output "PASS: $($sourceRelative.Count) non-Markdown файлів збігаються."
```

Проміжні тести запускає `yarn student:test 08 openrouter`, а завершеність поточної роботи – `yarn student:check 08 openrouter`. Зелений успадкований baseline ще не підтверджує реалізацію нової теми.

Після звірки продовжуйте за [student guide](./student-guide.md), [starter map](./starter-code-guide.md), [homework](./homework.md) та [roadmap](./roadmap-code-guide.md). Якщо окремий підготовлений навчальний ресурс потрібно додати, його шлях і причина описані в roadmap. Ручна адаптація попереднього source не потрібна.

## Автоматичний перехід викладача

Для вже підготовленого спільного dev/ команда corepack yarn dev:next перевіряє попередній етап і автоматично готує наступний canonical starter. Це необов’язкова teacher lane, а не вимога до студента. Перед переходом збережіть роботу; не запускайте команду повторно, якщо нове заняття вже почалося.
