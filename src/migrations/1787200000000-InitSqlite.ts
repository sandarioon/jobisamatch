import { MigrationInterface, QueryRunner } from 'typeorm';

// Одна миграция вместо четырёх постгресовых: у пользователей база пустая,
// история изменений схемы им не нужна, а ALTER TABLE в SQLite слишком
// ограничен, чтобы воспроизводить её по шагам.
export class InitSqlite1787200000000 implements MigrationInterface {
    name = 'InitSqlite1787200000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        // Интроспекция чеков в TypeORM (AbstractSqliteQueryRunner.js) разбирает
        // "sql" из sqlite_master регуляркой без флагов /s и /m:
        // /CONSTRAINT "([^"]*)" CHECK ?(\(.*?\))([,]|[)]$)/g. Она требует, чтобы
        // запятая или закрывающая скобка сразу после CHECK стояла на той же
        // строке, что и сам CHECK. Поэтому ниже CONSTRAINT — однострочный, а
        // закрывающая скобка CREATE TABLE слита с его закрывающей скобкой на
        // той же строке (SQLite обрезает только внешние пробелы вокруг всего
        // запроса, но не переносы строк внутри). Перенос скобки CREATE TABLE
        // на отдельную строку регулярка не видит: CHECK пропадает из
        // table.checks, TypeORM решает, что сущность и БД разошлись, и
        // migration:generate начинает на каждом прогоне генерировать пустую
        // миграцию-перестройку таблицы.
        await queryRunner.query(`
            CREATE TABLE "jobs" (
                "job_id" varchar PRIMARY KEY NOT NULL,
                "url" text,
                "title" text,
                "company" text,
                "company_url" text,
                "location" text,
                "workplace_type" text,
                "employment_type" text,
                "seniority" text,
                "salary" text,
                "posted_at" text,
                "applicants_count" integer,
                "description" text,
                "recruiter_name" text,
                "recruiter_url" text,
                "recruiter_headline" text,
                "pills" text,
                "primary_description_raw" text,
                "page_url" text,
                "source" text,
                "collected_at" text,
                "first_seen_at" text NOT NULL,
                "updated_at" text NOT NULL,
                "raw" text NOT NULL,
                "content_hash" text,
                "applied" boolean NOT NULL DEFAULT (0),
                "relevance_score" real,
                "relevance_reasoning" text,
                "relevance_scored_at" text,
                CONSTRAINT "CHK_jobs_relevance_score_range" CHECK ("relevance_score" IS NULL OR ("relevance_score" >= 0 AND "relevance_score" <= 1)))
        `);

        await queryRunner.query(`CREATE INDEX "IDX_jobs_company" ON "jobs" ("company")`);
        await queryRunner.query(`CREATE INDEX "IDX_jobs_updated_at" ON "jobs" ("updated_at")`);
        await queryRunner.query(
            `CREATE INDEX "IDX_jobs_relevance_score" ON "jobs" ("relevance_score")`,
        );

        // Частичный: у строк без company или без описания хеш неинформативен —
        // все пустые описания дали бы один и тот же md5 и склеились бы в одну
        // вакансию. LinkedIn публикует одну вакансию отдельным job_id под каждый
        // город, этот индекс их и склеивает.
        await queryRunner.query(`
            CREATE UNIQUE INDEX "UQ_jobs_company_content_hash"
            ON "jobs" ("company", "content_hash")
            WHERE "company" IS NOT NULL AND "description" IS NOT NULL AND "description" <> ''
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "UQ_jobs_company_content_hash"`);
        await queryRunner.query(`DROP INDEX "IDX_jobs_relevance_score"`);
        await queryRunner.query(`DROP INDEX "IDX_jobs_updated_at"`);
        await queryRunner.query(`DROP INDEX "IDX_jobs_company"`);
        await queryRunner.query(`DROP TABLE "jobs"`);
    }
}
