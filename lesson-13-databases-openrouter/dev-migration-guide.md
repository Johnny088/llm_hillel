# Перехід в плаский dev і перевірка Lesson 13

## Мета, цінність та опис проєкту

### 🎯 Мета проєкту

Підготувати одну актуальну робочу копію в `my-dev/lesson-13-databases-openrouter/` і перевіряти її, зберігаючи завершену основу Lesson 12.

### 💎 Практична цінність застосунку

Послідовний перехід зберігає вже виконану роботу, а перевірка завершеності аналізує саме студентську копію.

### ⚙️ Що робить застосунок

Lesson 13 додає до успадкованих правил безпеки каталог PostgreSQL, пошук за близькістю векторів і контрольований запис.

## Робочий каталог і команди

Усі команди запускаються з кореня практичного репозиторію, де розташований `package.json`. Студентські файли розташовані прямо в `my-dev/lesson-13-databases-openrouter/`, наприклад, в `my-dev/lesson-13-databases-openrouter/src/`, а не в додатковій підпапці. Шляхи покрокового плану відносні до кореня `my-dev/lesson-13-databases-openrouter/`.

### Чистий старт

Для нового Lesson 13 виконайте:

```powershell
yarn student:init 13 openrouter
```

Одноразова команда `yarn student:init 13 openrouter` створює `my-dev/lesson-13-databases-openrouter/` із Lesson 13 starter. Вона відмовляється перезаписувати наявну папку. Кореневий `.env` зберігається; ключ не потрібно показувати або копіювати в команду. Ініціалізація не звертається до зовнішнього сервісу.

### Підготовка наступного заняття після Lesson 12

Якщо Lesson 12 завершено в іншій робочій копії, спершу перевірте її. `student:init` створює нову копію з канонічного starter і не переносить зміни з іншої папки:

```powershell
yarn student:check 12 openrouter
yarn student:init 13 openrouter
```

Нова копія починається з готової основи попереднього заняття. Виконуйте роботу Lesson 13 лише в `my-dev/lesson-13-databases-openrouter/` за [покроковим планом з кодом](roadmap-code-guide.md). Перед першою `student:check` або `student:eval` спершу підготуйте disposable PostgreSQL нижче; init не потребує бази. Не запускайте init повторно поверх наявної роботи.

Якщо Lesson 13 вже почато, зберігайте поточний `my-dev/lesson-13-databases-openrouter/` і продовжуйте реалізацію. Не запускайте `student:init` повторно поверх наявної роботи.

## Перевірка завершеності

Після підготовки окремої disposable PostgreSQL команда перевірить, яких файлів бази бракує:

```powershell
yarn student:check 13 openrouter
```

Це повідомлення про початковий стан, не успішний результат. Для `student:check` потрібна підготовлена окрема disposable PostgreSQL із gate-змінними з наступного розділу. `student:test` можна запускати без бази. Після реалізації виконайте перевірку власної копії:

```powershell
yarn student:test 13 openrouter
yarn student:eval 13 openrouter
yarn student:check 13 openrouter
```

`student:test` запускає модульні тести без PostgreSQL, `student:eval` – локальне оцінювання, а `student:check` перевіряє форматування, стиль коду, типи й повноту Lesson 13 для каталогу `my-dev/lesson-13-databases-openrouter/`. Перевірка еталонного рішення чи запис про етап роботи не замінюють перевірку власної копії. Для повної реалізації Lesson 13 `student:eval` запускає каталогове оцінювання з PostgreSQL, а `student:check` завжди потребує ізольованої disposable PostgreSQL. Підготуйте її за наступним розділом перед запуском цих команд.

Для локального застосунку `yarn student:dev 13 openrouter` читає кореневий `.env` і запускає fixture-копію студентської роботи. Після редагування файлів зупиніть процес і запустіть команду знову, щоб fixture отримала новий код. Автоматичні тести й completion gates `.env` не завантажують.

### Ізольована PostgreSQL для `student:check` та `student:eval`

`yarn student:test 13 openrouter` запускає unit-тести й не потребує PostgreSQL. `student:check` завжди потребує окремого локального disposable-сервера; `student:eval` потребує його, коли запускає каталогове оцінювання. Автоматичні команди не завантажують `.env` і не створюють базу, ролі чи паролі. Не використовуйте стандартну команду `db:lesson13:openrouter:up` для студентських перевірок: її Compose-файл зберігає дані в постійному named volume на порту `5434`.

Нижче наведений приклад для PowerShell. Він запускає окремий контейнер на `127.0.0.1:55434` без тому даних; `--rm` видаляє контейнер після зупинки. Використовуються локальні приклади ролей з `.env.example`. Не використовуйте ці приклади для іншої бази. Переконайтеся, що ім’я контейнера й порт вільні.

Перевірте, чи вільний порт `55434`. На Windows команда `netsh interface ipv4 show excludedportrange protocol=tcp` показує зарезервовані діапазони. Якщо порт недоступний, виберіть вільний, наприклад `25434`, і замініть `55434` одночасно в `--publish`, `COURSE_TEST_DATABASE_PORT` та всіх URL нижче. Не використовуйте порти робочих БД `5433` і `5434`. Дані в `tmpfs` зникають після зупинки контейнера.

```powershell
$repoRoot = (Get-Location).Path
docker run --detach --rm --name course-openrouter-test `
  --env POSTGRES_DB=ai_agents_openrouter `
  --env POSTGRES_USER=course_admin `
  --env POSTGRES_PASSWORD=course_admin_password `
  --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=768m `
  --publish 127.0.0.1:55434:5432 `
  --mount "type=bind,source=$repoRoot/lesson-13-databases-openrouter/solution/db/migrations/001_catalog.sql,target=/docker-entrypoint-initdb.d/001_catalog.sql,readonly" `
  --mount "type=bind,source=$repoRoot/lesson-13-databases-openrouter/solution/db/seed.sql,target=/docker-entrypoint-initdb.d/002_seed.sql,readonly" `
  pgvector/pgvector:0.8.5-pg17-bookworm
if ($LASTEXITCODE -ne 0) { throw "Не вдалося створити контейнер. Зупиніть перевірку." }
```

Дочекайтеся готовності PostgreSQL в тому самому вікні PowerShell. Контейнер не має persistent volume, а readiness-check завершується помилкою, якщо сервер не готовий за 30 секунд.

```powershell
$ready = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
  docker exec course-openrouter-test pg_isready -h 127.0.0.1 -U course_admin -d ai_agents_openrouter *> $null
  if ($LASTEXITCODE -eq 0) { $ready = $true; break }
  Start-Sleep -Seconds 1
}
if (-not $ready) { throw 'PostgreSQL не запустилася за 30 секунд.' }
```

Після готовності PostgreSQL задайте змінні в тому самому вікні PowerShell. Для Lesson 13 усі чотири URL потрібні перевіркам бази; назви ролей і приклади паролів мають збігатися з початковими SQL та `.env.example`. Після bootstrap виконайте штатну адміністративну міграцію, яка створить checkpoint schemas і grants. Її не слід монтувати як init SQL: `PostgresSaver.setup` має виконатися перед SQL для runtime.

```powershell
$env:STUDENT_TEST_DATABASE_DISPOSABLE = '1'
$env:COURSE_TEST_DATABASE_PORT = '55434'
$env:LESSON13_OPENROUTER_ADMIN_DATABASE_URL = 'postgresql://course_admin:course_admin_password@127.0.0.1:55434/ai_agents_openrouter'
$env:LESSON13_OPENROUTER_READ_DATABASE_URL = 'postgresql://catalog_reader:catalog_reader_password@127.0.0.1:55434/ai_agents_openrouter'
$env:LESSON13_OPENROUTER_WRITE_DATABASE_URL = 'postgresql://catalog_writer:catalog_writer_password@127.0.0.1:55434/ai_agents_openrouter'
$env:LESSON13_OPENROUTER_AGENT_DATABASE_URL = 'postgresql://catalog_agent_runtime:catalog_agent_runtime_password@127.0.0.1:55434/ai_agents_openrouter'

yarn db:lesson13:openrouter:migrate
if ($LASTEXITCODE -ne 0) { throw "Міграція каталогу завершилася помилкою." }
```

Для занять 14–16 додатково підготуйте таблиці чату в тому самому вікні PowerShell. Перевірте, що URL чату й усі URL каталогу посилаються на той самий одноразовий сервер.

```powershell
$env:LESSON14_OPENROUTER_DATABASE_URL = 'postgresql://chat_app:chat_app_password@127.0.0.1:55434/ai_agents_openrouter'
corepack yarn db:lesson14:openrouter:migrate
if ($LASTEXITCODE -ne 0) { throw "Міграція чату завершилася помилкою." }
```

Ці значення діють лише в поточному процесі. Запустіть потрібний gate в цьому ж вікні. Для Lessons 14–16 використовуйте ту саму ізольовану базу й порт; completion harness формує URL для своїх PostgreSQL перевірок. `STUDENT_TEST_DATABASE_DISPOSABLE=1` є вашою заявою про ізоляцію, а не автоматичним доказом, що база disposable. Перевірте адресу перед запуском; не спрямовуйте gate на особисту базу. Після перевірок зупиніть лише створений контейнер командою `docker stop course-openrouter-test`.

Після реалізації виконайте `yarn student:check 13 openrouter`. Команда перевіряє файли `my-dev/lesson-13-databases-openrouter/`, зокрема модульні тести й каталогове оцінювання з тестовою PostgreSQL.

### Інтеграційні тести студентської копії

Після успішного `student:check` в тому самому shell, де задано чотири URL одноразової PostgreSQL, запустіть набір інтеграційних тестів своєї копії. Тести змінюють і відновлюють навчальні записи в цій базі.

```powershell
yarn vitest run --maxWorkers=1 --fileParallelism=false my-dev/lesson-13-databases-openrouter/integration-tests
```

## Перевірки еталонного рішення з базою даних

Інтеграційні тести PostgreSQL і перевірка каталогу перевіряють еталонне рішення та використовують локальну тестову базу:

```powershell
corepack yarn db:lesson13:openrouter:up
corepack yarn db:lesson13:openrouter:migrate
yarn test:lesson13:openrouter:integration
yarn eval:lesson13:openrouter:catalog
```

Запускайте інтеграційні тести окремо від перевірки каталогу, оскільки та заново готує дані тестової бази. Перевірки працюють зі справжньою PostgreSQL та pgvector, але створюють повторювані тестові вектори без OpenRouter. Seed зберігає ідентифікатор моделі вектора та оновлює його, якщо вибраний режим має іншу модель. Щоб переключити провайдера, повторіть seed: без прапорця для локальних векторів, з `--live` для OpenRouter. Live seed може викликати платний API й потребує ключ із кореневого `./.env`.

Запускайте Docker-сервіс на стандартному порту `5434`. Перевірка використовує тестове середовище й не підключається до бази, адресу якої випадково залишили в `.env`.
