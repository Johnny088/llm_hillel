# Lesson 06 OpenRouter – підготовка студентської копії

## Мета, цінність та опис проєкту

### 🎯 Мета проєкту

Створити студентську копію з поточного Lesson 06 starter, що вже містить успадковану memory основу.

### 💎 Практична цінність застосунку

Точна tracked-копія дає відтворювану основу та не захоплює secrets, runtime data або роботу поза starter manifest.

### ⚙️ Що робить застосунок

Candidate продовжує RAG roadmap поверх підготовленого коду; ручний перенос чи ремонт попереднього solution не є вимогою.

## Мета й межі

Копію створює `yarn student:init 06 openrouter`. Команда використовує канонічний `lesson-06-rag-openrouter/starter/`, містить потрібну попередню основу й README нового уроку та відмовляється перезаписувати наявний `my-dev/lesson-06-rag-openrouter/`. Студенту не потрібно вручну переносити чи ремонтувати попередній solution.

Ця довідка є необов’язковою інструкцією для окремої student-копії й не змінює спільний teacher dev/. Якщо викладач продовжує dev/ після завершеного заняття, штатний dev:next бере підготовлену основу автоматично. Команди нижче запускаються з кореня практичного репозиторію.

**Тема:** RAG retrieval, citations і відмова без релевантного контексту.

## Створити копію

Команди виконуються з кореня клону репозиторію, де є `package.json`. Init запускається один раз. Якщо папка вже існує, робота продовжується в ній без перезапису.

```powershell
yarn student:init 06 openrouter
if ($LASTEXITCODE -ne 0) { throw 'Студентська копія не створена. Наявна робота не перезаписується.' }
```

CLI копіює підготовлений starter, не переносить секрети або runtime-дані та коригує зовнішні відносні Markdown-посилання для нового розташування.

## Звірити основу до першої зміни

Ця необов’язкова перевірка звіряє байти non-Markdown файлів. Markdown може відрізнятися після правильного перебазування посилань; це очікувана поведінка `student:init`.

```powershell
$repositoryRoot = (Get-Location).Path
$starterRoot = Join-Path $repositoryRoot 'lesson-06-rag-openrouter/starter'
$copyRoot = (Resolve-Path -LiteralPath 'my-dev/lesson-06-rag-openrouter').Path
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

Проміжні тести запускає `yarn student:test 06 openrouter`, а завершеність поточної роботи – `yarn student:check 06 openrouter`. Зелений успадкований baseline ще не підтверджує реалізацію нової теми.

Після звірки продовжуйте за [student guide](./student-guide.md), [starter map](./starter-code-guide.md), [homework](./homework.md) та [roadmap](./roadmap-code-guide.md). Якщо окремий підготовлений навчальний ресурс потрібно додати, його шлях і причина описані в roadmap. Ручна адаптація попереднього source не потрібна.

## Автоматичний перехід викладача

Для вже підготовленого спільного dev/ команда corepack yarn dev:next перевіряє попередній етап і автоматично готує наступний canonical starter. Це необов’язкова teacher lane, а не вимога до студента. Перед переходом збережіть роботу; не запускайте команду повторно, якщо нове заняття вже почалося.
