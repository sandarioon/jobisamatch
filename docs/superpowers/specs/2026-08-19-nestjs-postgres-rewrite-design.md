# LinkedIn Backend: переезд на NestJS + Postgres

Дата: 2026-08-19

## Задача

Текущий бэкенд — два файла на голом Node (`src/server.js`, `src/db.js`), нулевые
зависимости, хранилище `node:sqlite`. Он принимает job'ы от Tampermonkey-скрипта
`tampermonkey.user.js` и складывает их в `data/jobs.db`.

Переписываем на NestJS + PostgreSQL в Docker (порт 5446), сохраняя контракт
`POST /jobs`, чтобы userscript не пришлось менять.

## Что не переносим

В SQLite одна тестовая строка — миграция данных не нужна. `src/server.js`,
`src/db.js` и каталог `data/` удаляются, `data/` уходит в `.gitignore`.

## Стек

- NestJS 11, TypeScript, Node >= 22
- TypeORM 0.3 + `pg`, `synchronize: false`, схема только через миграции
- `@nestjs/config`, `class-validator` + `class-transformer`
- `docker-compose.yml`: `postgres:17`, контейнер `linkedin-backend-postgres`,
  порт `5446:5432`, named volume, healthcheck (по конвенции соседних проектов,
  занимающих 5443–5445)
- Приложение запускается локально (`yarn start:dev`), в Docker только БД

## Структура

```
linkedin-backend/
  docker-compose.yml
  .env / .env.example
  package.json tsconfig.json nest-cli.json eslint.config.mjs .prettierrc
  tampermonkey.user.js
  src/
    main.ts                       ValidationPipe, слушает HOST:PORT
    app.module.ts                 ConfigModule.forRoot + TypeOrmModule.forRootAsync
    config/data-source.ts         DataSourceOptions для модуля и для CLI миграций
    jobs/
      jobs.module.ts
      jobs.controller.ts          POST /jobs, GET /jobs, GET /jobs/:jobId
      jobs.service.ts             upsert + маппинг payload -> колонки
      dto/create-job.dto.ts
      dto/list-jobs.dto.ts
      entities/job.entity.ts
    common/logging.interceptor.ts
    health/health.controller.ts   GET /health
    health/health.module.ts
  migrations/<timestamp>-CreateJobs.ts
```

`config/data-source.ts` — единственный источник опций подключения: его импортирует
и `TypeOrmModule.forRootAsync`, и TypeORM CLI (`migration:generate` / `migration:run`).

## Схема данных

Таблица `jobs`, первичный ключ `job_id varchar` (LinkedIn job id, приходит от
скрипта). Плоские колонки повторяют текущую SQLite-схему:

| колонка | тип |
|---|---|
| `job_id` | `varchar` PK |
| `url`, `title`, `company`, `company_url`, `location` | `text` null |
| `workplace_type`, `employment_type`, `seniority`, `salary` | `text` null |
| `posted_at`, `collected_at`, `page_url`, `source` | `text` null |
| `applicants_count` | `int` null |
| `description` | `text` null |
| `recruiter_name`, `recruiter_url`, `recruiter_headline` | `text` null |
| `primary_description_raw` | `text` null |
| `pills` | `jsonb` null |
| `raw` | `jsonb` not null |
| `first_seen_at`, `updated_at` | `timestamptz` not null |

Индексы: `company`, `updated_at`.

`posted_at` и `collected_at` остаются текстом: LinkedIn отдаёт их в свободном
формате ("2 weeks ago"), парсинг — отдельная задача, не входит в переезд.

Пустая строка, `null` и `undefined` в payload одинаково маппятся в `NULL`
(как в текущем `str()`); `applicants_count` принимает число или числовую строку,
иначе `NULL` (как текущий `int()`).

## Upsert

Один запрос вместо нынешних двух (SELECT + INSERT):

```sql
INSERT INTO jobs (...) VALUES (...)
ON CONFLICT (job_id) DO UPDATE SET ... , updated_at = EXCLUDED.updated_at
RETURNING (xmax = 0) AS created
```

`first_seen_at` в списке `DO UPDATE SET` отсутствует и потому не перезаписывается.
`xmax = 0` истинно только для только что вставленной строки — это и есть флаг
`created`, который возвращается клиенту.

## HTTP-контракт

| метод | путь | ответ |
|---|---|---|
| `POST` | `/jobs` | `200 { ok: true, jobId: string, created: boolean }` |
| `GET` | `/jobs?page&limit&company&q` | `200 { items, total, page, limit }` |
| `GET` | `/jobs/:jobId` | `200 <job>` либо `404` |
| `GET` | `/health` | `200 { ok: true }` |

`POST /jobs` отвечает именно `200`, а не дефолтным для NestJS `201`: userscript
уже написан под текущий ответ, менять его в этой задаче не хотим.

`ValidationPipe` настраивается с `whitelist: false`: LinkedIn присылает поля,
которых нет в DTO, и они должны целиком попасть в `raw`. DTO проверяет только
известные поля, обязательное — `jobId` (непустая строка после trim; число
приводится к строке). Ошибка валидации — `400` с текстом от class-validator.

`GET /jobs`: `page` >= 1 (по умолчанию 1), `limit` 1..100 (по умолчанию 20),
`company` — точное совпадение, `q` — поиск по `title` и `description`
(`ILIKE %q%`). Сортировка по `updated_at DESC`.

## Логирование

`LoggingInterceptor` пишет в stdout по образцу нынешнего трейса:
`→ POST /jobs from <ip> origin=<origin>` на входе и `← POST /jobs 200` на выходе.
Именно этот лог помог отличить клиентскую блокировку (Chrome LNA) от серверной
ошибки, поэтому его сохраняем. Файловый `requests.log` убираем — сервер
запускается из терминала, где stdout виден.

CORS не включаем: userscript ходит через `GM_xmlhttpRequest`, которому CORS не нужен.

## Конфигурация

`.env` (и `.env.example` в репозитории):

```
PORT=3030
HOST=127.0.0.1
POSTGRES_HOST=localhost
POSTGRES_PORT=5446
POSTGRES_USER=linkedin
POSTGRES_PASSWORD=linkedin
POSTGRES_DB=linkedin
```

`.env` уходит в `.gitignore`.

## Тесты

Разработка по TDD.

- Unit на маппинг payload -> entity: пустая строка/`undefined` -> `NULL`,
  `applicants_count` из числовой строки, нечисловое значение -> `NULL`,
  вложенный `recruiter` -> три плоские колонки, `pills` -> `jsonb`,
  `raw` содержит исходное тело целиком, включая неизвестные поля.
- E2E через `supertest` против той же докерной Postgres, база `linkedin_test`:
  - `POST /jobs` новым `jobId` -> `created: true`;
  - повторный `POST` тем же `jobId` с изменённым `title` -> `created: false`,
    `title` обновился, `first_seen_at` не изменился, `updated_at` вырос;
  - `POST` без `jobId` -> `400`;
  - `GET /jobs` отдаёт пагинацию и фильтр по `company`;
  - `GET /jobs/:jobId` -> `404` на неизвестном id;
  - `GET /health` -> `200`.

## Скрипты package.json

`start`, `start:dev`, `build`, `test`, `test:e2e`, `lint`,
`migration:generate`, `migration:run`, `migration:revert`.

## Порядок работ

1. Поднять docker-compose с Postgres на 5446, проверить подключение.
2. Скаффолд NestJS + конфиг + `data-source.ts`.
3. Entity + первая миграция, `migration:run`.
4. Маппинг и upsert в `JobsService` по TDD.
5. Контроллер: `POST /jobs`, затем `GET /jobs`, `GET /jobs/:jobId`, `/health`.
6. `LoggingInterceptor`.
7. E2E-прогон, ручная проверка через userscript на реальной вакансии.
8. Удалить `src/server.js`, `src/db.js`, `data/`.
