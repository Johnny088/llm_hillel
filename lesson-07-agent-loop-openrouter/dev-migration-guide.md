# Lesson 07 OpenRouter – підготовка студентської копії

> Цей документ описує лише replay в ізольованому викладацькому fixture. Студентська й викладацька кандидатна робота ведеться в `my-dev/lesson-07-agent-loop-openrouter/` через `yarn student:init 07 openrouter`; цей гайд не є студентським маршрутом.

## Мета, цінність та опис проєкту

### 🎯 Мета проєкту

Створити окрему робочу копію поточного Lesson 07 starter із готовою Lesson 06 основою.

### 💎 Практична цінність застосунку

Manifest-копія відділяє незмінний baseline від нового коду Agent Loop і захищає інші локальні напрацювання.

### ⚙️ Що робить застосунок

Candidate починає з підготовленого RAG коду; попередній solution не потрібно переносити вручну або ремонтувати.

## Мета й межі

Student candidate починається з підготовленого канонічного lesson-07-agent-loop-openrouter/starter/ поточного заняття. Він уже містить потрібну попередню основу й README нового уроку. Студенту не потрібно вручну переносити чи ремонтувати попередній solution або запускати обов’язкову dev-міграцію.

Ця довідка є необов’язковою інструкцією для окремої student-копії й не змінює спільний teacher dev/. Якщо викладач продовжує dev/ після завершеного заняття, штатний dev:next бере підготовлену основу автоматично. Команди нижче запускаються з кореня практичного репозиторію.

**Тема:** Agent Loop, tools, observations, stop reasons і safe trace.

## Створити копію

Команди виконуються з кореня клону репозиторію, де є `package.json`. Init запускається один раз. Якщо папка вже існує, робота продовжується в ній без перезапису.

```powershell
yarn student:init 07 openrouter
if ($LASTEXITCODE -ne 0) { throw 'Студентська копія не створена. Наявна робота не перезаписується.' }
```

CLI копіює підготовлений starter, не переносить секрети або runtime-дані та коригує зовнішні відносні Markdown-посилання для нового розташування.

## Звірити основу до першої зміни

Ця необов’язкова перевірка звіряє байти non-Markdown файлів. Markdown може відрізнятися після правильного перебазування посилань; це очікувана поведінка `student:init`.

```powershell
$repositoryRoot = (Get-Location).Path
$starterRoot = Join-Path $repositoryRoot 'lesson-07-agent-loop-openrouter/starter'
$copyRoot = (Resolve-Path -LiteralPath 'my-dev/lesson-07-agent-loop-openrouter').Path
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

Проміжні тести запускає `yarn student:test 07 openrouter`, а завершеність поточної роботи – `yarn student:check 07 openrouter`. Зелений успадкований baseline ще не підтверджує реалізацію нової теми.

Після звірки продовжуйте за [student guide](./student-guide.md), [starter map](./starter-code-guide.md), [homework](./homework.md) та [roadmap](./roadmap-code-guide.md). Якщо окремий підготовлений навчальний ресурс потрібно додати, його шлях і причина описані в roadmap. Ручна адаптація попереднього source не потрібна.

Під час звірки реалізації збережіть контракт міток `search_course_knowledge`: в одному `AgentLoop.run()` різні пари джерело/фрагмент отримують `[C1]`, `[C2]`, а повтор тієї самої пари зберігає мітку. Кожний окремий або паралельний запуск має власну нумерацію з `[C1]`.

## Автоматичний перехід викладача

Для вже підготовленого спільного dev/ команда corepack yarn dev:next перевіряє попередній етап і автоматично готує наступний canonical starter. Це необов’язкова teacher lane, а не вимога до студента. Перед переходом збережіть роботу; не запускайте команду повторно, якщо нове заняття вже почалося.
