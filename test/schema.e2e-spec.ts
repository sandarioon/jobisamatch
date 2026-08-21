import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../src/config/data-source';
import { Job } from '../src/jobs/entities/job.entity';

describe('схема SQLite', () => {
    let dir: string;
    let dataSource: DataSource;

    beforeAll(async () => {
        dir = mkdtempSync(join(tmpdir(), 'jobisamatch-schema-'));
        process.env.JOBISAMATCH_HOME = dir;
        dataSource = new DataSource(buildDataSourceOptions());
        await dataSource.initialize();
    });

    afterAll(async () => {
        await dataSource.destroy();
        rmSync(dir, { recursive: true, force: true });
    });

    it('создаёт таблицу jobs со всеми колонками', async () => {
        const columns: Array<{ name: string }> = await dataSource.query(
            "PRAGMA table_info('jobs')",
        );
        const names = columns.map((column) => column.name);

        expect(names).toEqual(
            expect.arrayContaining([
                'job_id',
                'company',
                'description',
                'pills',
                'raw',
                'first_seen_at',
                'updated_at',
                'content_hash',
                'applied',
                'relevance_score',
                'relevance_reasoning',
                'relevance_scored_at',
            ]),
        );
    });

    // Схема из миграции не расходится с сущностью: если бы разошлась, TypeORM
    // решил бы, что нужно перестроить таблицу, и migration:generate стал бы
    // на каждом прогоне генерировать пустую миграцию-перестройку (так уже было
    // с четырёхстрочным форматированием CHECK — регулярка интроспекции в
    // TypeORM не подхватывала его, см. отчёт по I-1).
    it('не расходится с сущностью — schema builder не хочет ничего менять', async () => {
        const { upQueries } = await dataSource.driver.createSchemaBuilder().log();

        expect(upQueries).toEqual([]);
    });

    it('создаёт частичный уникальный индекс дедупликации', async () => {
        const indexes: Array<{ name: string; unique: number; partial: number }> =
            await dataSource.query("PRAGMA index_list('jobs')");
        const dedup = indexes.find((index) => index.name === 'UQ_jobs_company_content_hash');

        expect(dedup).toBeDefined();
        expect(dedup!.unique).toBe(1);
        expect(dedup!.partial).toBe(1);
    });

    // PRAGMA index_list не показывает ни колонки индекса, ни текст предиката —
    // индекс по ("title", "content_hash") или без "description" <> '' прошёл бы
    // предыдущий тест точно так же. Здесь пингуется состав и порядок колонок.
    it('частичный индекс дедупликации построен по (company, content_hash)', async () => {
        const columns: Array<{ name: string }> = await dataSource.query(
            "PRAGMA index_info('UQ_jobs_company_content_hash')",
        );

        expect(columns.map((column) => column.name)).toEqual(['company', 'content_hash']);
    });

    // Поведенческая проверка того же индекса: она пингует не только состав
    // колонок, но и сам предикат WHERE — именно "description" <> '' не даёт
    // склеиться вакансиям без описания.
    it('дедуплицирует непустые описания, но не трогает пустые', async () => {
        await dataSource.query(
            `INSERT INTO jobs (job_id, company, description, first_seen_at, updated_at, raw, applied, content_hash)
             VALUES ('dup-1', 'Acme', 'desc', '2026-08-21T10:00:00.000Z', '2026-08-21T10:00:00.000Z', '{}', 0, 'hash-1')`,
        );

        await expect(
            dataSource.query(
                `INSERT INTO jobs (job_id, company, description, first_seen_at, updated_at, raw, applied, content_hash)
                 VALUES ('dup-2', 'Acme', 'desc', '2026-08-21T10:00:00.000Z', '2026-08-21T10:00:00.000Z', '{}', 0, 'hash-1')`,
            ),
        ).rejects.toThrow();

        await dataSource.query(
            `INSERT INTO jobs (job_id, company, description, first_seen_at, updated_at, raw, applied, content_hash)
             VALUES ('empty-1', 'Acme', '', '2026-08-21T10:00:00.000Z', '2026-08-21T10:00:00.000Z', '{}', 0, 'hash-2')`,
        );
        await dataSource.query(
            `INSERT INTO jobs (job_id, company, description, first_seen_at, updated_at, raw, applied, content_hash)
             VALUES ('empty-2', 'Acme', '', '2026-08-21T10:00:00.000Z', '2026-08-21T10:00:00.000Z', '{}', 0, 'hash-2')`,
        );

        const empties: unknown[] = await dataSource.query(
            "SELECT job_id FROM jobs WHERE job_id IN ('empty-1', 'empty-2')",
        );
        expect(empties).toHaveLength(2);
    });

    it('создаёт индексы по company, updated_at и relevance_score', async () => {
        const indexes: Array<{ name: string }> = await dataSource.query(
            "PRAGMA index_list('jobs')",
        );
        const names = indexes.map((index) => index.name);

        expect(names).toEqual(
            expect.arrayContaining([
                'IDX_jobs_company',
                'IDX_jobs_updated_at',
                'IDX_jobs_relevance_score',
            ]),
        );
    });

    // Круговой прогон через репозиторий: SQLite хранит даты строками, JSON —
    // текстом, boolean — числом, поэтому важно, что трансформеры возвращают
    // приложению те же типы, что и раньше отдавал Postgres.
    it('возвращает даты, JSON и boolean в исходных типах', async () => {
        const repository = dataSource.getRepository(Job);
        const firstSeenAt = new Date('2026-08-21T10:00:00.000Z');

        await repository.save({
            jobId: 'round-trip',
            company: 'Acme',
            description: 'desc',
            pills: ['Remote', 'Full-time'],
            raw: { keep: 'me' },
            firstSeenAt,
            updatedAt: firstSeenAt,
            applied: false,
            relevanceScore: 0.85,
            relevanceScoredAt: firstSeenAt,
        });

        const saved = await repository.findOneByOrFail({ jobId: 'round-trip' });

        expect(saved.firstSeenAt).toBeInstanceOf(Date);
        expect(saved.firstSeenAt.toISOString()).toBe('2026-08-21T10:00:00.000Z');
        expect(saved.relevanceScoredAt!.toISOString()).toBe('2026-08-21T10:00:00.000Z');
        expect(saved.pills).toEqual(['Remote', 'Full-time']);
        expect(saved.raw).toEqual({ keep: 'me' });
        expect(saved.applied).toBe(false);
        expect(saved.relevanceScore).toBe(0.85);
    });

    it('отклоняет оценку вне диапазона 0..1', async () => {
        await expect(
            dataSource.query(
                "INSERT INTO jobs (job_id, first_seen_at, updated_at, raw, applied, relevance_score) VALUES ('bad', '2026-08-21T10:00:00.000Z', '2026-08-21T10:00:00.000Z', '{}', 0, 1.5)",
            ),
        ).rejects.toThrow(/CHECK constraint failed/);
    });
});
