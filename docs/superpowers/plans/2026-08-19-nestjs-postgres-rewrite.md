# LinkedIn Backend на NestJS + Postgres — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Переписать бэкенд сбора LinkedIn-вакансий с голого Node + SQLite на NestJS + PostgreSQL в Docker, сохранив контракт `POST /jobs` для Tampermonkey-скрипта.

**Architecture:** NestJS-приложение с одним доменным модулем `jobs` и health-эндпоинтом. TypeORM 0.3 отвечает за подключение, entity и миграции; сам upsert выполняется одним сырым SQL-запросом `INSERT ... ON CONFLICT ... RETURNING (xmax = 0)`, потому что TypeORM не умеет возвращать признак «вставили или обновили». Postgres поднимается в docker-compose на порту 5446, приложение запускается локально.

**Tech Stack:** NestJS 11, TypeScript 5, TypeORM 0.3 + `pg`, `@nestjs/config`, `class-validator`/`class-transformer`, Jest + supertest, Docker Compose с `postgres:17`.

**Spec:** `docs/superpowers/specs/2026-08-19-nestjs-postgres-rewrite-design.md`

## Global Constraints

- Рабочий каталог всех команд — `/Users/sandarion/Claude/personal_assistant/linkedin-backend`.
- Пакетный менеджер — **yarn** (в проекте уже есть `yarn.lock`).
- Node >= 22.
- **Никаких git-операций.** Не выполнять `git add`, `git commit`, `git branch`, `git push`. Проект не инициализирован как git-репозиторий; изменения остаются в рабочем дереве. Там, где обычный план ставил бы коммит, стоит шаг верификации.
- `synchronize: false` всегда. Схема меняется только миграциями.
- Порт Postgres на хосте — **5446** (5443–5445 заняты соседними проектами).
- Порт приложения — 3030, хост 127.0.0.1 (как в текущем сервере).
- `POST /jobs` отвечает статусом **200**, а не дефолтным для NestJS 201.
- `ValidationPipe` идёт с `whitelist: false` — неизвестные поля LinkedIn обязаны долетать до колонки `raw`.
- Именование колонок в БД — `snake_case`, полей в TypeScript — `camelCase`.
- Файл `tampermonkey.user.js` в корне проекта не трогаем: контракт подстраиваем под него, а не наоборот.

---

### Task 1: Postgres в Docker и конфигурация окружения

Поднимаем базу и фиксируем переменные окружения. Без этого ни одна следующая задача не проверяется.

**Files:**
- Create: `docker-compose.yml`
- Create: `docker/init-test-db.sql`
- Create: `.env`
- Create: `.env.example`
- Modify: `.gitignore`

**Interfaces:**
- Consumes: ничего.
- Produces: работающая Postgres на `localhost:5446` с базами `linkedin` и `linkedin_test`, пользователь `linkedin` / пароль `linkedin`. Переменные `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `PORT`, `HOST`.

- [ ] **Step 1: Написать docker-compose.yml**

```yaml
services:
  postgres:
    image: postgres:17
    container_name: linkedin-backend-postgres
    restart: unless-stopped
    environment:
      POSTGRES_USER: linkedin
      POSTGRES_PASSWORD: linkedin
      POSTGRES_DB: linkedin
    ports:
      - '5446:5432'
    volumes:
      - linkedin-backend-pgdata:/var/lib/postgresql/data
      - ./docker/init-test-db.sql:/docker-entrypoint-initdb.d/init-test-db.sql:ro
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U linkedin -d linkedin']
      interval: 5s
      timeout: 5s
      retries: 10

volumes:
  linkedin-backend-pgdata:
```

Скрипты из `/docker-entrypoint-initdb.d/` выполняются только при первой инициализации пустого volume — этого достаточно, база создаётся один раз.

- [ ] **Step 2: Написать docker/init-test-db.sql**

```sql
CREATE DATABASE linkedin_test OWNER linkedin;
```

- [ ] **Step 3: Написать .env.example**

```
PORT=3030
HOST=127.0.0.1
POSTGRES_HOST=localhost
POSTGRES_PORT=5446
POSTGRES_USER=linkedin
POSTGRES_PASSWORD=linkedin
POSTGRES_DB=linkedin
```

- [ ] **Step 4: Скопировать .env.example в .env**

Run: `cp .env.example .env`

- [ ] **Step 5: Дополнить .gitignore**

Дописать в конец файла (не переписывая существующее содержимое):

```
.env
dist/
data/
```

- [ ] **Step 6: Поднять базу**

Run: `docker compose up -d`
Expected: контейнер `linkedin-backend-postgres` в статусе `healthy` (проверить `docker compose ps`).

- [ ] **Step 7: Проверить подключение и наличие обеих баз**

Run: `docker exec linkedin-backend-postgres psql -U linkedin -d linkedin -c "\l" | grep linkedin`
Expected: в выводе есть и `linkedin`, и `linkedin_test`.

---

### Task 2: Скаффолд NestJS и подключение к Postgres

Собираем минимальное работающее приложение с health-эндпоинтом. Тест этой задачи — e2e на `GET /health`, он же доказывает, что бутстрап и подключение к БД живые.

**Files:**
- Modify: `package.json` (полностью переписать)
- Create: `tsconfig.json`
- Create: `tsconfig.build.json`
- Create: `nest-cli.json`
- Create: `.prettierrc`
- Create: `eslint.config.mjs`
- Create: `src/main.ts`
- Create: `src/app.module.ts`
- Create: `src/config/data-source.ts`
- Create: `src/health/health.controller.ts`
- Create: `src/health/health.module.ts`
- Create: `test/jest-e2e.json`
- Test: `test/health.e2e-spec.ts`

**Interfaces:**
- Consumes: переменные окружения из Task 1.
- Produces:
  - `buildDataSourceOptions(config: ConfigService): DataSourceOptions` из `src/config/data-source.ts`;
  - default export — инициализируемый `DataSource` для TypeORM CLI;
  - `AppModule` из `src/app.module.ts`;
  - yarn-скрипты `start`, `start:dev`, `build`, `test`, `test:e2e`, `migration:generate`, `migration:run`, `migration:revert`.

- [ ] **Step 1: Переписать package.json**

Ключевое отличие от текущего файла: убрано `"type": "module"` (NestJS компилируется в CommonJS).

```json
{
  "name": "linkedin-backend",
  "version": "2.0.0",
  "private": true,
  "description": "Receives jobs collected by the LinkedIn Job Collector userscript and stores them in PostgreSQL",
  "engines": {
    "node": ">=22"
  },
  "scripts": {
    "build": "nest build",
    "start": "nest start",
    "start:dev": "nest start --watch",
    "start:prod": "node dist/main",
    "test": "jest",
    "test:e2e": "jest --config ./test/jest-e2e.json --runInBand",
    "lint": "eslint \"{src,test}/**/*.ts\" --fix",
    "format": "prettier --write \"{src,test}/**/*.ts\"",
    "typeorm": "typeorm-ts-node-commonjs -d src/config/data-source.ts",
    "migration:generate": "yarn typeorm migration:generate",
    "migration:run": "yarn typeorm migration:run",
    "migration:revert": "yarn typeorm migration:revert"
  },
  "dependencies": {
    "@nestjs/common": "^11.0.0",
    "@nestjs/config": "^4.0.0",
    "@nestjs/core": "^11.0.0",
    "@nestjs/platform-express": "^11.0.0",
    "@nestjs/typeorm": "^11.0.0",
    "class-transformer": "^0.5.1",
    "class-validator": "^0.14.1",
    "dotenv": "^16.4.5",
    "pg": "^8.13.0",
    "reflect-metadata": "^0.2.2",
    "rxjs": "^7.8.1",
    "typeorm": "^0.3.20"
  },
  "devDependencies": {
    "@nestjs/cli": "^11.0.0",
    "@nestjs/schematics": "^11.0.0",
    "@nestjs/testing": "^11.0.0",
    "@types/jest": "^29.5.12",
    "@types/node": "^22.0.0",
    "@types/supertest": "^6.0.2",
    "eslint": "^9.13.0",
    "eslint-config-prettier": "^9.1.0",
    "eslint-plugin-prettier": "^5.2.1",
    "jest": "^29.7.0",
    "prettier": "^3.3.3",
    "supertest": "^7.0.0",
    "ts-jest": "^29.2.5",
    "ts-node": "^10.9.2",
    "typescript": "^5.6.0",
    "typescript-eslint": "^8.10.0"
  },
  "jest": {
    "moduleFileExtensions": ["js", "json", "ts"],
    "rootDir": "src",
    "testRegex": ".*\\.spec\\.ts$",
    "transform": {
      "^.+\\.(t|j)s$": "ts-jest"
    },
    "testEnvironment": "node"
  }
}
```

- [ ] **Step 2: Написать tsconfig.json**

```json
{
  "compilerOptions": {
    "module": "commonjs",
    "declaration": false,
    "removeComments": true,
    "emitDecoratorMetadata": true,
    "experimentalDecorators": true,
    "allowSyntheticDefaultImports": true,
    "target": "ES2023",
    "sourceMap": true,
    "outDir": "./dist",
    "baseUrl": "./",
    "incremental": true,
    "skipLibCheck": true,
    "strictNullChecks": true,
    "forceConsistentCasingInFileNames": true,
    "noImplicitAny": false,
    "strictBindCallApply": false,
    "noFallthroughCasesInSwitch": false,
    "esModuleInterop": true
  }
}
```

- [ ] **Step 3: Написать tsconfig.build.json**

```json
{
  "extends": "./tsconfig.json",
  "exclude": ["node_modules", "test", "dist", "migrations", "**/*spec.ts"]
}
```

`migrations` обязательно в `exclude`: иначе `tsc` включает корневой каталог
миграций в компиляцию, `rootDir` поднимается до корня проекта, и сборка кладёт
точку входа в `dist/src/main.js` вместо `dist/main.js` — `yarn start` и
`start:prod` перестают находить файл.

- [ ] **Step 4: Написать nest-cli.json**

```json
{
  "$schema": "https://json.nestjs.com/schema.json",
  "collection": "@nestjs/schematics",
  "sourceRoot": "src",
  "compilerOptions": {
    "deleteOutDir": true
  }
}
```

- [ ] **Step 5: Написать .prettierrc**

```json
{
  "singleQuote": true,
  "trailingComma": "all",
  "printWidth": 100,
  "tabWidth": 4
}
```

- [ ] **Step 6: Написать eslint.config.mjs**

```javascript
// @ts-check
import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';

export default tseslint.config(
    { ignores: ['dist/**', 'node_modules/**', 'migrations/**'] },
    eslint.configs.recommended,
    ...tseslint.configs.recommended,
    eslintPluginPrettierRecommended,
    {
        languageOptions: {
            sourceType: 'commonjs',
            parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
        },
        rules: {
            '@typescript-eslint/no-explicit-any': 'off',
            '@typescript-eslint/no-unsafe-assignment': 'off',
            '@typescript-eslint/no-unsafe-member-access': 'off',
        },
    },
);
```

- [ ] **Step 7: Установить зависимости**

Run: `yarn install`
Expected: установка завершается без ошибок, появляется `node_modules/@nestjs`.

- [ ] **Step 8: Написать src/config/data-source.ts**

Один источник опций подключения: его использует и `TypeOrmModule`, и TypeORM CLI. `new ConfigService()` без `ConfigModule` читает `process.env` — этого достаточно для CLI, а `dotenv/config` подтягивает `.env`.

```typescript
import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { DataSource, DataSourceOptions } from 'typeorm';
import { Job } from '../jobs/entities/job.entity';

export function buildDataSourceOptions(config: ConfigService): DataSourceOptions {
    return {
        type: 'postgres',
        host: config.get<string>('POSTGRES_HOST', 'localhost'),
        port: Number(config.get<string>('POSTGRES_PORT', '5446')),
        username: config.get<string>('POSTGRES_USER', 'linkedin'),
        password: config.get<string>('POSTGRES_PASSWORD', 'linkedin'),
        database: config.get<string>('POSTGRES_DB', 'linkedin'),
        entities: [Job],
        synchronize: false,
        logging: false,
    };
}

// Миграции подключаются только к CLI-датасорсу: приложение их не запускает,
// а собранный dist не смог бы сделать require() .ts-файла. Глоб резолвится
// относительно process.cwd(), то есть корня проекта.
export default new DataSource({
    ...buildDataSourceOptions(new ConfigService()),
    migrations: ['migrations/*.ts'],
});
```

Глоб миграций не должен попадать в опции, которые получает `TypeOrmModule`:
в e2e это сходит с рук (ts-jest умеет требовать `.ts`), но собранное
приложение падает на старте с `Cannot require() ES Module ...CreateJobs.ts`.

Файл `src/jobs/entities/job.entity.ts` появляется в Task 3. Пока его нет, этот импорт не скомпилируется, поэтому на Step 7 создать заглушку `src/jobs/entities/job.entity.ts` с содержимым:

```typescript
import { Entity, PrimaryColumn } from 'typeorm';

@Entity('jobs')
export class Job {
    @PrimaryColumn({ name: 'job_id', type: 'varchar' })
    jobId: string;
}
```

Task 3 заменит её на полную версию.

- [ ] **Step 9: Написать src/health/health.controller.ts**

```typescript
import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
    @Get()
    check(): { ok: true } {
        return { ok: true };
    }
}
```

- [ ] **Step 10: Написать src/health/health.module.ts**

```typescript
import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';

@Module({
    controllers: [HealthController],
})
export class HealthModule {}
```

- [ ] **Step 11: Написать src/app.module.ts**

`JobsModule` появится в Task 4 — сейчас его в списке импортов нет.

```typescript
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { buildDataSourceOptions } from './config/data-source';
import { HealthModule } from './health/health.module';

@Module({
    imports: [
        // В e2e переменные приходят из test/setup-e2e.ts; чтение .env их бы перебило.
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: process.env.NODE_ENV === 'test' }),
        TypeOrmModule.forRootAsync({
            imports: [ConfigModule],
            inject: [ConfigService],
            useFactory: (config: ConfigService) => buildDataSourceOptions(config),
        }),
        HealthModule,
    ],
})
export class AppModule {}
```

- [ ] **Step 12: Написать src/main.ts**

```typescript
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
    const app = await NestFactory.create(AppModule);
    const config = app.get(ConfigService);

    // whitelist: false — LinkedIn присылает поля, которых нет в DTO,
    // и они должны целиком попасть в колонку raw.
    app.useGlobalPipes(
        new ValidationPipe({
            whitelist: false,
            transform: true,
            transformOptions: { enableImplicitConversion: false },
        }),
    );

    const port = Number(config.get<string>('PORT', '3030'));
    const host = config.get<string>('HOST', '127.0.0.1');

    await app.listen(port, host);
    console.log(`LinkedIn collector backend listening on http://${host}:${port}`);
    console.log(`Point the userscript at http://${host}:${port}/jobs`);
}

void bootstrap();
```

- [ ] **Step 13: Написать test/jest-e2e.json**

```json
{
  "moduleFileExtensions": ["js", "json", "ts"],
  "rootDir": ".",
  "testEnvironment": "node",
  "testRegex": ".e2e-spec.ts$",
  "transform": {
    "^.+\\.(t|j)s$": "ts-jest"
  },
  "setupFiles": ["<rootDir>/setup-e2e.ts"]
}
```

- [ ] **Step 14: Написать test/setup-e2e.ts**

E2E всегда работают с отдельной базой `linkedin_test`, чтобы не затирать собранные вакансии.

```typescript
import 'dotenv/config';

process.env.NODE_ENV = 'test';
process.env.POSTGRES_DB = 'linkedin_test';
```

`dotenv` не перезаписывает уже заданные переменные, а `ConfigModule` при
`NODE_ENV === 'test'` вообще не читает `.env` — поэтому `linkedin_test`
гарантированно побеждает значение из файла.

- [ ] **Step 15: Написать падающий e2e-тест на /health**

Файл `test/health.e2e-spec.ts`:

```typescript
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';

describe('GET /health', () => {
    let app: INestApplication;

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
        app = moduleRef.createNestApplication();
        await app.init();
    });

    afterAll(async () => {
        await app.close();
    });

    it('отвечает 200 и { ok: true }', async () => {
        const response = await request(app.getHttpServer()).get('/health').expect(200);
        expect(response.body).toEqual({ ok: true });
    });
});
```

- [ ] **Step 16: Запустить e2e и убедиться, что он проходит**

Run: `yarn test:e2e`
Expected: PASS. Если падает с `ECONNREFUSED` — не поднята база из Task 1; если с `database "linkedin_test" does not exist` — volume создавался до появления `docker/init-test-db.sql`, тогда выполнить `docker exec linkedin-backend-postgres psql -U linkedin -d linkedin -c 'CREATE DATABASE linkedin_test OWNER linkedin;'`.

- [ ] **Step 17: Проверить ручной запуск**

Run: `yarn build`
Expected: сборка без ошибок TypeScript.

---

### Task 3: Entity `Job` и первая миграция

**Files:**
- Modify: `src/jobs/entities/job.entity.ts` (заменить заглушку из Task 2)
- Create: `migrations/<timestamp>-CreateJobs.ts` (генерируется CLI)

**Interfaces:**
- Consumes: `buildDataSourceOptions` из Task 2.
- Produces: класс `Job` с полями `jobId, url, title, company, companyUrl, location, workplaceType, employmentType, seniority, salary, postedAt, applicantsCount, description, recruiterName, recruiterUrl, recruiterHeadline, pills, primaryDescriptionRaw, pageUrl, source, collectedAt, firstSeenAt, updatedAt, raw` и таблица `jobs` в базе.

- [ ] **Step 1: Написать полную версию src/jobs/entities/job.entity.ts**

`posted_at` и `collected_at` остаются текстом: LinkedIn отдаёт их в свободном формате («2 weeks ago»), парсинг — отдельная задача.

```typescript
import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('jobs')
export class Job {
    @PrimaryColumn({ name: 'job_id', type: 'varchar' })
    jobId: string;

    @Column({ type: 'text', nullable: true })
    url: string | null;

    @Column({ type: 'text', nullable: true })
    title: string | null;

    @Index()
    @Column({ type: 'text', nullable: true })
    company: string | null;

    @Column({ name: 'company_url', type: 'text', nullable: true })
    companyUrl: string | null;

    @Column({ type: 'text', nullable: true })
    location: string | null;

    @Column({ name: 'workplace_type', type: 'text', nullable: true })
    workplaceType: string | null;

    @Column({ name: 'employment_type', type: 'text', nullable: true })
    employmentType: string | null;

    @Column({ type: 'text', nullable: true })
    seniority: string | null;

    @Column({ type: 'text', nullable: true })
    salary: string | null;

    @Column({ name: 'posted_at', type: 'text', nullable: true })
    postedAt: string | null;

    @Column({ name: 'applicants_count', type: 'int', nullable: true })
    applicantsCount: number | null;

    @Column({ type: 'text', nullable: true })
    description: string | null;

    @Column({ name: 'recruiter_name', type: 'text', nullable: true })
    recruiterName: string | null;

    @Column({ name: 'recruiter_url', type: 'text', nullable: true })
    recruiterUrl: string | null;

    @Column({ name: 'recruiter_headline', type: 'text', nullable: true })
    recruiterHeadline: string | null;

    @Column({ type: 'jsonb', nullable: true })
    pills: unknown;

    @Column({ name: 'primary_description_raw', type: 'text', nullable: true })
    primaryDescriptionRaw: string | null;

    @Column({ name: 'page_url', type: 'text', nullable: true })
    pageUrl: string | null;

    @Column({ type: 'text', nullable: true })
    source: string | null;

    @Column({ name: 'collected_at', type: 'text', nullable: true })
    collectedAt: string | null;

    @Column({ name: 'first_seen_at', type: 'timestamptz' })
    firstSeenAt: Date;

    @Index()
    @Column({ name: 'updated_at', type: 'timestamptz' })
    updatedAt: Date;

    @Column({ type: 'jsonb' })
    raw: Record<string, unknown>;
}
```

- [ ] **Step 2: Сгенерировать миграцию**

Run: `yarn migration:generate migrations/CreateJobs`
Expected: создан файл `migrations/<timestamp>-CreateJobs.ts` с `CREATE TABLE "jobs"` и двумя `CREATE INDEX`.

- [ ] **Step 3: Прочитать сгенерированную миграцию и проверить её**

Убедиться, что в `up()`:
- `"job_id" character varying NOT NULL` и `PRIMARY KEY ("job_id")`;
- `"pills" jsonb` (nullable), `"raw" jsonb NOT NULL`;
- `"first_seen_at" TIMESTAMP WITH TIME ZONE NOT NULL`, `"updated_at" TIMESTAMP WITH TIME ZONE NOT NULL`;
- `"applicants_count" integer` (nullable);
- индексы по `company` и `updated_at`.

Если чего-то не хватает — исправить entity и перегенерировать, а не править миграцию руками.

- [ ] **Step 4: Применить миграцию к рабочей базе**

Run: `yarn migration:run`
Expected: `Migration CreateJobs<timestamp> has been executed successfully.`

- [ ] **Step 5: Применить миграцию к тестовой базе**

Run: `POSTGRES_DB=linkedin_test yarn migration:run`
Expected: та же строка об успешном выполнении.

- [ ] **Step 6: Проверить схему в базе**

Run: `docker exec linkedin-backend-postgres psql -U linkedin -d linkedin -c "\d jobs"`
Expected: 24 колонки, первичный ключ по `job_id`, индексы по `company` и `updated_at`.

---

### Task 4: Маппинг payload → строка таблицы

Маппинг вынесен из `jobs.service.ts` в отдельный `job.mapper.ts` (спека описывала его внутри сервиса): это чистые функции без зависимостей от Nest и БД, их unit-тесты не требуют поднятого приложения. Это самая хрупкая часть переезда: именно здесь воспроизводится поведение старых `str()` и `int()` из `src/db.js`.

**Files:**
- Create: `src/jobs/job.mapper.ts`
- Test: `src/jobs/job.mapper.spec.ts`

**Interfaces:**
- Consumes: ничего.
- Produces:
  - `JOB_COLUMNS: readonly string[]` — порядок колонок для INSERT;
  - `interface JobRow { [column: string]: string | number | Date | null }`;
  - `toJobRow(payload: Record<string, unknown>, now: Date): JobRow`.

Task 5 использует `JOB_COLUMNS` и `toJobRow` для построения upsert-запроса.

- [ ] **Step 1: Написать падающие unit-тесты**

Файл `src/jobs/job.mapper.spec.ts`:

```typescript
import { JOB_COLUMNS, toJobRow } from './job.mapper';

describe('toJobRow', () => {
    const now = new Date('2026-08-19T10:00:00.000Z');

    it('раскладывает плоские поля по колонкам', () => {
        const row = toJobRow(
            { jobId: '4321', title: 'Backend Engineer', company: 'Acme', companyUrl: 'https://x/company/acme' },
            now,
        );

        expect(row.job_id).toBe('4321');
        expect(row.title).toBe('Backend Engineer');
        expect(row.company).toBe('Acme');
        expect(row.company_url).toBe('https://x/company/acme');
    });

    it('превращает пустую строку, null и undefined в NULL', () => {
        const row = toJobRow({ jobId: '1', title: '', company: null, location: undefined }, now);

        expect(row.title).toBeNull();
        expect(row.company).toBeNull();
        expect(row.location).toBeNull();
    });

    it('приводит нестроковые значения к строке', () => {
        const row = toJobRow({ jobId: 4321, salary: 5000 }, now);

        expect(row.job_id).toBe('4321');
        expect(row.salary).toBe('5000');
    });

    it('разбирает applicantsCount из числа и числовой строки', () => {
        expect(toJobRow({ jobId: '1', applicantsCount: 27 }, now).applicants_count).toBe(27);
        expect(toJobRow({ jobId: '1', applicantsCount: '27' }, now).applicants_count).toBe(27);
        expect(toJobRow({ jobId: '1', applicantsCount: 27.9 }, now).applicants_count).toBe(27);
    });

    it('кладёт NULL, если applicantsCount не число', () => {
        expect(toJobRow({ jobId: '1', applicantsCount: 'over 100' }, now).applicants_count).toBeNull();
        expect(toJobRow({ jobId: '1' }, now).applicants_count).toBeNull();
    });

    it('раскладывает вложенный recruiter по трём колонкам', () => {
        const row = toJobRow(
            {
                jobId: '1',
                recruiter: { name: 'Jane Doe', profileUrl: 'https://x/in/jane', headline: 'Tech Recruiter' },
            },
            now,
        );

        expect(row.recruiter_name).toBe('Jane Doe');
        expect(row.recruiter_url).toBe('https://x/in/jane');
        expect(row.recruiter_headline).toBe('Tech Recruiter');
    });

    it('переживает recruiter не-объектом', () => {
        const row = toJobRow({ jobId: '1', recruiter: 'Jane Doe' }, now);

        expect(row.recruiter_name).toBeNull();
        expect(row.recruiter_url).toBeNull();
        expect(row.recruiter_headline).toBeNull();
    });

    it('сериализует pills в JSON, а отсутствующие pills в NULL', () => {
        expect(toJobRow({ jobId: '1', pills: ['Remote', 'Full-time'] }, now).pills).toBe(
            '["Remote","Full-time"]',
        );
        expect(toJobRow({ jobId: '1' }, now).pills).toBeNull();
    });

    it('кладёт в raw полное тело, включая неизвестные поля', () => {
        const payload = { jobId: '1', title: 'Dev', brandNewLinkedInField: 42 };

        expect(JSON.parse(toJobRow(payload, now).raw as string)).toEqual(payload);
    });

    it('ставит first_seen_at и updated_at равными переданному now', () => {
        const row = toJobRow({ jobId: '1' }, now);

        expect(row.first_seen_at).toBe(now);
        expect(row.updated_at).toBe(now);
    });

    it('возвращает значение для каждой колонки из JOB_COLUMNS', () => {
        const row = toJobRow({ jobId: '1' }, now);

        for (const column of JOB_COLUMNS) {
            expect(Object.prototype.hasOwnProperty.call(row, column)).toBe(true);
        }
        expect(Object.keys(row)).toHaveLength(JOB_COLUMNS.length);
    });
});
```

- [ ] **Step 2: Запустить тесты и убедиться, что они падают**

Run: `yarn test src/jobs/job.mapper.spec.ts`
Expected: FAIL — `Cannot find module './job.mapper'`.

- [ ] **Step 3: Написать src/jobs/job.mapper.ts**

```typescript
export const JOB_COLUMNS = [
    'job_id',
    'url',
    'title',
    'company',
    'company_url',
    'location',
    'workplace_type',
    'employment_type',
    'seniority',
    'salary',
    'posted_at',
    'applicants_count',
    'description',
    'recruiter_name',
    'recruiter_url',
    'recruiter_headline',
    'pills',
    'primary_description_raw',
    'page_url',
    'source',
    'collected_at',
    'first_seen_at',
    'updated_at',
    'raw',
] as const;

export type JobColumn = (typeof JOB_COLUMNS)[number];

export type JobRow = Record<JobColumn, string | number | Date | null>;

// Пустая строка так же бесполезна, как отсутствующее поле — обе превращаются в NULL.
function str(value: unknown): string | null {
    if (value === null || value === undefined || value === '') return null;
    return typeof value === 'string' ? value : String(value);
}

function int(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
        return Math.trunc(Number(value));
    }
    return null;
}

// jsonb-параметры передаём строкой, чтобы не зависеть от того,
// как драйвер решит сериализовать объект.
function json(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    return JSON.stringify(value);
}

export function toJobRow(payload: Record<string, unknown>, now: Date): JobRow {
    const recruiter =
        payload.recruiter && typeof payload.recruiter === 'object' && !Array.isArray(payload.recruiter)
            ? (payload.recruiter as Record<string, unknown>)
            : {};

    return {
        job_id: str(payload.jobId),
        url: str(payload.url),
        title: str(payload.title),
        company: str(payload.company),
        company_url: str(payload.companyUrl),
        location: str(payload.location),
        workplace_type: str(payload.workplaceType),
        employment_type: str(payload.employmentType),
        seniority: str(payload.seniority),
        salary: str(payload.salary),
        posted_at: str(payload.postedAt),
        applicants_count: int(payload.applicantsCount),
        description: str(payload.description),
        recruiter_name: str(recruiter.name),
        recruiter_url: str(recruiter.profileUrl),
        recruiter_headline: str(recruiter.headline),
        pills: json(payload.pills),
        primary_description_raw: str(payload.primaryDescriptionRaw),
        page_url: str(payload.pageUrl),
        source: str(payload.source),
        collected_at: str(payload.collectedAt),
        first_seen_at: now,
        updated_at: now,
        raw: JSON.stringify(payload),
    };
}
```

- [ ] **Step 4: Запустить тесты и убедиться, что они проходят**

Run: `yarn test src/jobs/job.mapper.spec.ts`
Expected: PASS, 10 тестов.

---

### Task 5: `POST /jobs` — upsert с признаком created

**Files:**
- Create: `src/jobs/dto/create-job.dto.ts`
- Create: `src/jobs/jobs.service.ts`
- Create: `src/jobs/jobs.controller.ts`
- Create: `src/jobs/jobs.module.ts`
- Modify: `src/app.module.ts` (добавить `JobsModule` в `imports`)
- Test: `test/jobs.e2e-spec.ts`

**Interfaces:**
- Consumes: `JOB_COLUMNS`, `toJobRow` из Task 4; `Job` из Task 3.
- Produces:
  - `CreateJobDto` с обязательным `jobId: string`;
  - `JobsService.save(payload: Record<string, unknown>): Promise<{ created: boolean }>`;
  - `JobsModule`.

Task 6 добавит в этот же сервис и контроллер методы чтения.

- [ ] **Step 1: Написать src/jobs/dto/create-job.dto.ts**

Индексная сигнатура нужна, чтобы неизвестные поля LinkedIn пережили `class-transformer` и попали в `raw`.

```typescript
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreateJobDto {
    @Transform(({ value }) => {
        if (typeof value === 'number') return String(value);
        if (typeof value === 'string') return value.trim();
        return value;
    })
    @IsString()
    @IsNotEmpty()
    jobId: string;

    @IsOptional()
    @IsString()
    url?: string;

    @IsOptional()
    @IsString()
    title?: string;

    @IsOptional()
    @IsString()
    company?: string;

    [key: string]: unknown;
}
```

- [ ] **Step 2: Написать падающий e2e-тест**

Файл `test/jobs.e2e-spec.ts`:

```typescript
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { AppModule } from '../src/app.module';

describe('POST /jobs', () => {
    let app: INestApplication;
    let dataSource: DataSource;

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
        app = moduleRef.createNestApplication();
        app.useGlobalPipes(new ValidationPipe({ whitelist: false, transform: true }));
        await app.init();
        dataSource = app.get(DataSource);
    });

    beforeEach(async () => {
        await dataSource.query('TRUNCATE TABLE jobs');
    });

    afterAll(async () => {
        await app.close();
    });

    const payload = {
        jobId: '4321',
        title: 'Backend Engineer',
        company: 'Acme',
        location: 'Da Nang, Vietnam',
        applicantsCount: 27,
        pills: ['Remote', 'Full-time'],
        recruiter: { name: 'Jane Doe', profileUrl: 'https://x/in/jane', headline: 'Recruiter' },
        somethingLinkedInAddedYesterday: 'keep me',
    };

    it('создаёт вакансию и отвечает created: true', async () => {
        const response = await request(app.getHttpServer()).post('/jobs').send(payload).expect(200);

        expect(response.body).toEqual({ ok: true, jobId: '4321', created: true });
    });

    it('на повторной отправке обновляет строку и отвечает created: false', async () => {
        await request(app.getHttpServer()).post('/jobs').send(payload).expect(200);
        const [before] = await dataSource.query('SELECT first_seen_at, updated_at FROM jobs');

        const second = await request(app.getHttpServer())
            .post('/jobs')
            .send({ ...payload, title: 'Senior Backend Engineer' })
            .expect(200);

        expect(second.body).toEqual({ ok: true, jobId: '4321', created: false });

        const [after] = await dataSource.query(
            'SELECT title, first_seen_at, updated_at FROM jobs',
        );
        expect(after.title).toBe('Senior Backend Engineer');
        expect(after.first_seen_at.getTime()).toBe(before.first_seen_at.getTime());
        expect(after.updated_at.getTime()).toBeGreaterThanOrEqual(before.updated_at.getTime());

        const [{ count }] = await dataSource.query('SELECT COUNT(*)::int AS count FROM jobs');
        expect(count).toBe(1);
    });

    it('сохраняет вложенные и неизвестные поля', async () => {
        await request(app.getHttpServer()).post('/jobs').send(payload).expect(200);

        const [row] = await dataSource.query(
            'SELECT recruiter_name, applicants_count, pills, raw FROM jobs',
        );
        expect(row.recruiter_name).toBe('Jane Doe');
        expect(row.applicants_count).toBe(27);
        expect(row.pills).toEqual(['Remote', 'Full-time']);
        expect(row.raw.somethingLinkedInAddedYesterday).toBe('keep me');
    });

    it('отвечает 400 без jobId', async () => {
        await request(app.getHttpServer()).post('/jobs').send({ title: 'No id' }).expect(400);
    });

    it('отвечает 400 на пустой jobId', async () => {
        await request(app.getHttpServer()).post('/jobs').send({ jobId: '   ' }).expect(400);
    });
});
```

- [ ] **Step 3: Запустить тест и убедиться, что он падает**

Run: `yarn test:e2e test/jobs.e2e-spec.ts`
Expected: FAIL — все запросы отвечают 404, маршрут `POST /jobs` ещё не существует.

- [ ] **Step 4: Написать src/jobs/jobs.service.ts**

`xmax` — системная колонка Postgres: у только что вставленной строки она равна нулю, у обновлённой содержит id транзакции. Это и есть признак `created`, получаемый без дополнительного SELECT.

```typescript
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JOB_COLUMNS, toJobRow } from './job.mapper';

const IMMUTABLE_COLUMNS = new Set(['job_id', 'first_seen_at']);

const INSERT_COLUMNS = JOB_COLUMNS.map((column) => `"${column}"`).join(', ');
const PLACEHOLDERS = JOB_COLUMNS.map((_, index) => `$${index + 1}`).join(', ');
const UPDATE_ASSIGNMENTS = JOB_COLUMNS.filter((column) => !IMMUTABLE_COLUMNS.has(column))
    .map((column) => `"${column}" = EXCLUDED."${column}"`)
    .join(', ');

const UPSERT_SQL = `
INSERT INTO jobs (${INSERT_COLUMNS})
VALUES (${PLACEHOLDERS})
ON CONFLICT ("job_id") DO UPDATE SET ${UPDATE_ASSIGNMENTS}
RETURNING (xmax = 0) AS created
`;

@Injectable()
export class JobsService {
    constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

    async save(payload: Record<string, unknown>): Promise<{ created: boolean }> {
        const row = toJobRow(payload, new Date());
        const values = JOB_COLUMNS.map((column) => row[column]);
        const result = await this.dataSource.query(UPSERT_SQL, values);

        return { created: result[0].created === true };
    }
}
```

- [ ] **Step 5: Написать src/jobs/jobs.controller.ts**

```typescript
import { Body, Controller, HttpCode, Logger, Post } from '@nestjs/common';
import { CreateJobDto } from './dto/create-job.dto';
import { JobsService } from './jobs.service';

@Controller('jobs')
export class JobsController {
    private readonly logger = new Logger(JobsController.name);

    constructor(private readonly jobsService: JobsService) {}

    // 200, а не дефолтный для NestJS 201: userscript уже написан под текущий ответ.
    @Post()
    @HttpCode(200)
    async create(@Body() dto: CreateJobDto): Promise<{ ok: true; jobId: string; created: boolean }> {
        const payload = { ...dto } as Record<string, unknown>;
        const { created } = await this.jobsService.save(payload);

        this.logger.log(
            `${created ? 'saved  ' : 'updated'} ${dto.jobId} — ${dto.title || '(no title)'}` +
                `${dto.company ? ' @ ' + dto.company : ''}`,
        );

        return { ok: true, jobId: dto.jobId, created };
    }
}
```

- [ ] **Step 6: Написать src/jobs/jobs.module.ts**

```typescript
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Job } from './entities/job.entity';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';

@Module({
    imports: [TypeOrmModule.forFeature([Job])],
    controllers: [JobsController],
    providers: [JobsService],
})
export class JobsModule {}
```

- [ ] **Step 7: Подключить JobsModule в src/app.module.ts**

Добавить импорт `import { JobsModule } from './jobs/jobs.module';` и вписать `JobsModule` в массив `imports` перед `HealthModule`.

- [ ] **Step 8: Запустить e2e и убедиться, что тесты проходят**

Run: `yarn test:e2e test/jobs.e2e-spec.ts`
Expected: PASS, 5 тестов.

- [ ] **Step 9: Прогнать весь набор тестов**

Run: `yarn test && yarn test:e2e`
Expected: PASS во всех файлах.

---

### Task 6: Чтение — `GET /jobs` и `GET /jobs/:jobId`

**Files:**
- Create: `src/jobs/dto/list-jobs.dto.ts`
- Modify: `src/jobs/jobs.service.ts` (добавить `list` и `findOne`)
- Modify: `src/jobs/jobs.controller.ts` (добавить два GET-маршрута)
- Test: `test/jobs-read.e2e-spec.ts`

**Interfaces:**
- Consumes: `JobsService` из Task 5, `Job` из Task 3.
- Produces:
  - `ListJobsDto { page: number; limit: number; company?: string; q?: string }`;
  - `JobsService.list(dto: ListJobsDto): Promise<{ items: Job[]; total: number; page: number; limit: number }>`;
  - `JobsService.findOne(jobId: string): Promise<Job | null>`.

- [ ] **Step 1: Написать src/jobs/dto/list-jobs.dto.ts**

```typescript
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class ListJobsDto {
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    page: number = 1;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(100)
    limit: number = 20;

    @IsOptional()
    @IsString()
    company?: string;

    @IsOptional()
    @IsString()
    q?: string;
}
```

- [ ] **Step 2: Написать падающий e2e-тест**

Файл `test/jobs-read.e2e-spec.ts`:

```typescript
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { AppModule } from '../src/app.module';

describe('чтение вакансий', () => {
    let app: INestApplication;
    let dataSource: DataSource;

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
        app = moduleRef.createNestApplication();
        app.useGlobalPipes(new ValidationPipe({ whitelist: false, transform: true }));
        await app.init();
        dataSource = app.get(DataSource);
    });

    beforeEach(async () => {
        await dataSource.query('TRUNCATE TABLE jobs');
        await request(app.getHttpServer())
            .post('/jobs')
            .send({ jobId: '1', title: 'Backend Engineer', company: 'Acme', description: 'NestJS' });
        await request(app.getHttpServer())
            .post('/jobs')
            .send({ jobId: '2', title: 'Frontend Engineer', company: 'Globex', description: 'React' });
    });

    afterAll(async () => {
        await app.close();
    });

    it('GET /jobs отдаёт список с метаданными пагинации', async () => {
        const response = await request(app.getHttpServer()).get('/jobs').expect(200);

        expect(response.body.total).toBe(2);
        expect(response.body.page).toBe(1);
        expect(response.body.limit).toBe(20);
        expect(response.body.items).toHaveLength(2);
    });

    it('GET /jobs уважает limit и page', async () => {
        const response = await request(app.getHttpServer()).get('/jobs?limit=1&page=2').expect(200);

        expect(response.body.items).toHaveLength(1);
        expect(response.body.total).toBe(2);
        expect(response.body.limit).toBe(1);
        expect(response.body.page).toBe(2);
    });

    it('GET /jobs фильтрует по company', async () => {
        const response = await request(app.getHttpServer()).get('/jobs?company=Acme').expect(200);

        expect(response.body.items).toHaveLength(1);
        expect(response.body.items[0].jobId).toBe('1');
    });

    it('GET /jobs ищет по title и description без учёта регистра', async () => {
        const byTitle = await request(app.getHttpServer()).get('/jobs?q=frontend').expect(200);
        expect(byTitle.body.items.map((item) => item.jobId)).toEqual(['2']);

        const byDescription = await request(app.getHttpServer()).get('/jobs?q=nestjs').expect(200);
        expect(byDescription.body.items.map((item) => item.jobId)).toEqual(['1']);
    });

    it('GET /jobs отвечает 400 на limit больше 100', async () => {
        await request(app.getHttpServer()).get('/jobs?limit=500').expect(400);
    });

    it('GET /jobs/:jobId отдаёт вакансию', async () => {
        const response = await request(app.getHttpServer()).get('/jobs/1').expect(200);

        expect(response.body.jobId).toBe('1');
        expect(response.body.title).toBe('Backend Engineer');
    });

    it('GET /jobs/:jobId отвечает 404 на неизвестный id', async () => {
        await request(app.getHttpServer()).get('/jobs/does-not-exist').expect(404);
    });
});
```

- [ ] **Step 3: Запустить тест и убедиться, что он падает**

Run: `yarn test:e2e test/jobs-read.e2e-spec.ts`
Expected: FAIL — маршруты `GET /jobs` и `GET /jobs/:jobId` отвечают 404.

- [ ] **Step 4: Добавить методы чтения в src/jobs/jobs.service.ts**

Дописать в конструктор внедрение репозитория и два метода. Итоговый конструктор:

```typescript
    constructor(
        @InjectDataSource() private readonly dataSource: DataSource,
        @InjectRepository(Job) private readonly jobs: Repository<Job>,
    ) {}
```

Новые импорты: `import { InjectRepository } from '@nestjs/typeorm';`, `import { Repository } from 'typeorm';`, `import { Job } from './entities/job.entity';`, `import { ListJobsDto } from './dto/list-jobs.dto';`.

Методы:

```typescript
    async list(dto: ListJobsDto): Promise<{ items: Job[]; total: number; page: number; limit: number }> {
        const query = this.jobs.createQueryBuilder('job');

        if (dto.company) {
            query.andWhere('job.company = :company', { company: dto.company });
        }

        if (dto.q) {
            query.andWhere('(job.title ILIKE :q OR job.description ILIKE :q)', { q: `%${dto.q}%` });
        }

        const [items, total] = await query
            .orderBy('job.updatedAt', 'DESC')
            .skip((dto.page - 1) * dto.limit)
            .take(dto.limit)
            .getManyAndCount();

        return { items, total, page: dto.page, limit: dto.limit };
    }

    findOne(jobId: string): Promise<Job | null> {
        return this.jobs.findOne({ where: { jobId } });
    }
```

- [ ] **Step 5: Добавить маршруты в src/jobs/jobs.controller.ts**

Новые импорты: `Get`, `NotFoundException`, `Param`, `Query` из `@nestjs/common`; `ListJobsDto`; `Job`.

```typescript
    @Get()
    list(@Query() dto: ListJobsDto) {
        return this.jobsService.list(dto);
    }

    @Get(':jobId')
    async findOne(@Param('jobId') jobId: string): Promise<Job> {
        const job = await this.jobsService.findOne(jobId);

        if (!job) {
            throw new NotFoundException(`Job ${jobId} not found`);
        }

        return job;
    }
```

`@Get(':jobId')` объявляется **после** `@Get()`, иначе параметрический маршрут перехватит корневой.

- [ ] **Step 6: Запустить тест и убедиться, что он проходит**

Run: `yarn test:e2e test/jobs-read.e2e-spec.ts`
Expected: PASS, 7 тестов.

- [ ] **Step 7: Прогнать весь набор тестов**

Run: `yarn test && yarn test:e2e`
Expected: PASS.

---

### Task 7: Логирование запросов

Воспроизводим трейс `→ / ←` из старого сервера: именно он позволил отличить блокировку запроса браузером (Chrome Local Network Access) от ошибки сервера.

**Files:**
- Create: `src/common/logging.interceptor.ts`
- Modify: `src/main.ts` (подключить интерцептор глобально)
- Test: `src/common/logging.interceptor.spec.ts`

**Interfaces:**
- Consumes: ничего.
- Produces: `LoggingInterceptor implements NestInterceptor`.

- [ ] **Step 1: Написать падающий unit-тест**

Файл `src/common/logging.interceptor.spec.ts`:

```typescript
import { CallHandler, ExecutionContext, Logger } from '@nestjs/common';
import { of } from 'rxjs';
import { LoggingInterceptor } from './logging.interceptor';

function contextFor(request: Record<string, unknown>, statusCode: number): ExecutionContext {
    return {
        switchToHttp: () => ({
            getRequest: () => request,
            getResponse: () => ({ statusCode }),
        }),
    } as unknown as ExecutionContext;
}

describe('LoggingInterceptor', () => {
    it('логирует вход и выход запроса', async () => {
        const lines: string[] = [];
        jest.spyOn(Logger.prototype, 'log').mockImplementation((message: string) => {
            lines.push(message);
        });

        const interceptor = new LoggingInterceptor();
        const context = contextFor(
            { method: 'POST', originalUrl: '/jobs', ip: '127.0.0.1', headers: { origin: 'https://www.linkedin.com' } },
            200,
        );
        const next: CallHandler = { handle: () => of({ ok: true }) };

        await new Promise((resolve) => interceptor.intercept(context, next).subscribe(resolve));

        expect(lines[0]).toContain('→ POST /jobs');
        expect(lines[0]).toContain('127.0.0.1');
        expect(lines[0]).toContain('https://www.linkedin.com');
        expect(lines[1]).toContain('← POST /jobs 200');

        jest.restoreAllMocks();
    });
});
```

- [ ] **Step 2: Запустить тест и убедиться, что он падает**

Run: `yarn test src/common/logging.interceptor.spec.ts`
Expected: FAIL — `Cannot find module './logging.interceptor'`.

- [ ] **Step 3: Написать src/common/logging.interceptor.ts**

```typescript
import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';

// Каждый запрос логируется на входе: тишина здесь означает, что запрос
// не покинул браузер — так клиентская блокировка отличается от ошибки сервера.
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
    private readonly logger = new Logger('HTTP');

    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
        const http = context.switchToHttp();
        const request = http.getRequest();
        const route = `${request.method} ${request.originalUrl}`;

        this.logger.log(`→ ${route} from ${request.ip} origin=${request.headers.origin || '-'}`);

        return next.handle().pipe(
            tap({
                next: () => this.logger.log(`← ${route} ${http.getResponse().statusCode}`),
                error: (error) => this.logger.warn(`✗ ${route} failed: ${error.message}`),
            }),
        );
    }
}
```

- [ ] **Step 4: Запустить тест и убедиться, что он проходит**

Run: `yarn test src/common/logging.interceptor.spec.ts`
Expected: PASS.

- [ ] **Step 5: Подключить интерцептор в src/main.ts**

Добавить `import { LoggingInterceptor } from './common/logging.interceptor';` и строку `app.useGlobalInterceptors(new LoggingInterceptor());` сразу после `app.useGlobalPipes(...)`.

- [ ] **Step 6: Прогнать весь набор тестов**

Run: `yarn test && yarn test:e2e`
Expected: PASS.

---

### Task 8: Удаление старого бэкенда и ручная проверка

**Files:**
- Delete: `src/server.js`
- Delete: `src/db.js`
- Delete: `data/` (вместе с `jobs.db` и `requests.log`)
- Create: `README.md`

**Interfaces:**
- Consumes: всё предыдущее.
- Produces: рабочий проект без следов SQLite-версии.

- [ ] **Step 1: Убедиться, что старые файлы больше ни на что не влияют**

Run: `grep -rn "server.js\|db.js\|jobs.db\|node:sqlite" --include='*.ts' --include='*.json' --include='*.yml' --include='*.md' . | grep -v node_modules | grep -v docs/superpowers`
Expected: пусто.

- [ ] **Step 2: Удалить старые файлы**

Run: `rm -f src/server.js src/db.js && rm -rf data`

- [ ] **Step 3: Написать README.md**

```markdown
# LinkedIn Backend

Принимает вакансии, собранные Tampermonkey-скриптом `tampermonkey.user.js`,
и складывает их в PostgreSQL.

## Запуск

```bash
docker compose up -d          # Postgres на localhost:5446
cp .env.example .env          # если .env ещё нет
yarn install
yarn migration:run
yarn start:dev                # http://127.0.0.1:3030
```

## API

| Метод | Путь | Описание |
|---|---|---|
| `POST` | `/jobs` | Принимает вакансию, отвечает `{ ok, jobId, created }` |
| `GET` | `/jobs?page&limit&company&q` | Список с пагинацией |
| `GET` | `/jobs/:jobId` | Одна вакансия |
| `GET` | `/health` | Проверка живости |

## Userscript

Установить `tampermonkey.user.js` в Tampermonkey, в меню скрипта указать
endpoint `http://127.0.0.1:3030/jobs`.

## Тесты

```bash
yarn test                     # unit
yarn test:e2e                 # e2e, база linkedin_test
```

## Миграции

```bash
yarn migration:generate migrations/SomeChange
yarn migration:run
yarn migration:revert
```
```

- [ ] **Step 4: Прогнать полную проверку**

Run: `yarn build && yarn test && yarn test:e2e`
Expected: PASS во всех трёх командах.

- [ ] **Step 5: Проверить сервер вручную**

Run: `yarn start:dev` в отдельном терминале, затем в другом:

```bash
curl -s http://127.0.0.1:3030/health
curl -s -X POST http://127.0.0.1:3030/jobs -H 'Content-Type: application/json' \
  -d '{"jobId":"manual-1","title":"Manual check","company":"Acme"}'
curl -s http://127.0.0.1:3030/jobs
```

Expected: `{"ok":true}`, затем `{"ok":true,"jobId":"manual-1","created":true}`, затем список с одной вакансией. В логах сервера видны строки `→ POST /jobs` и `← POST /jobs 200`.

- [ ] **Step 6: Проверить сквозной сценарий через userscript**

Открыть в браузере страницу вакансии LinkedIn с установленным `tampermonkey.user.js`, endpoint которого указывает на `http://127.0.0.1:3030/jobs`, и собрать вакансию.

Expected: в логе сервера появляется `→ POST /jobs`, ответ 200, а `curl -s http://127.0.0.1:3030/jobs` показывает собранную вакансию с заполненными `title`, `company` и непустым `raw`.

Если запрос не доходит до сервера (в логе тишина) — это клиентская блокировка Chrome Local Network Access, а не проблема бэкенда; переезд на NestJS её не решает и не должен.

- [ ] **Step 7: Убрать за собой**

Run: `docker compose down` (данные остаются в volume `linkedin-backend-pgdata`).

Сообщить пользователю, что изменения лежат в рабочем дереве и не закоммичены — коммит он делает сам.
