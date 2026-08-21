import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { JobsService } from '../src/jobs/jobs.service';

describe('JobsService на SQLite', () => {
    let app: INestApplication;
    let service: JobsService;
    let dataSource: DataSource;
    let dir: string;

    beforeAll(async () => {
        dir = mkdtempSync(join(tmpdir(), 'jobisamatch-service-'));
        process.env.JOBISAMATCH_HOME = dir;

        const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
        app = moduleRef.createNestApplication();
        await app.init();
        service = app.get(JobsService);
        dataSource = app.get(DataSource);
    });

    afterAll(async () => {
        await app.close();
        rmSync(dir, { recursive: true, force: true });
    });

    beforeEach(async () => {
        await dataSource.query('DELETE FROM jobs');
    });

    it('отличает вставку от обновления без xmax', async () => {
        const first = await service.save({ jobId: '1', title: 'A' });
        expect(first).toEqual({ created: true, duplicate: false, canonicalJobId: null });

        const second = await service.save({ jobId: '1', title: 'B' });
        expect(second).toEqual({ created: false, duplicate: false, canonicalJobId: null });
    });

    it('распознаёт нарушение индекса дедупликации', async () => {
        await service.save({ jobId: '1', company: 'Acme', description: 'Backend engineer' });

        const duplicate = await service.save({
            jobId: '2',
            company: 'Acme',
            description: 'Backend  engineer',
        });

        expect(duplicate).toEqual({ created: false, duplicate: true, canonicalJobId: '1' });
    });

    it('пропускает нарушение первичного ключа мимо дедупликации', async () => {
        await service.save({ jobId: '1', company: 'Acme', description: 'One' });
        const again = await service.save({ jobId: '1', company: 'Acme', description: 'One' });

        expect(again.duplicate).toBe(false);
        expect(again.created).toBe(false);
    });

    // Регрессия: признак created выводился из сравнения first_seen_at с
    // «сейчас», а ISO-строка хранит миллисекунды — два сохранения внутри одной
    // миллисекунды были неразличимы, и обновление отвечало created: true.
    // Замороженные часы делают эту миллисекунду одной гарантированно.
    it('отличает обновление от вставки в ту же миллисекунду', async () => {
        jest.useFakeTimers({
            // Фейковыми делаем только Date: подмена таймеров и микрозадач
            // подвесила бы await внутри Nest и драйвера.
            doNotFake: [
                'hrtime',
                'nextTick',
                'performance',
                'queueMicrotask',
                'setImmediate',
                'setInterval',
                'setTimeout',
            ],
        });
        jest.setSystemTime(new Date('2026-08-21T00:00:00.000Z'));

        try {
            const first = await service.save({ jobId: '1', title: 'A' });
            const second = await service.save({ jobId: '1', title: 'B' });

            expect(first.created).toBe(true);
            expect(second.created).toBe(false);
        } finally {
            jest.useRealTimers();
        }
    });

    // Регрессия, ради которой заведена UDF ulower: без неё SQLite не
    // приводит регистр кириллицы и запрос не находит ничего.
    it('ищет по кириллице без учёта регистра', async () => {
        await service.save({ jobId: '1', title: 'Разработчик Backend' });

        const found = await service.list({ page: 1, limit: 20, q: 'разработчик' });
        expect(found.items.map((item) => item.jobId)).toEqual(['1']);

        const upper = await service.list({ page: 1, limit: 20, q: 'РАЗРАБОТЧИК' });
        expect(upper.items.map((item) => item.jobId)).toEqual(['1']);
    });

    it('ищет по описанию без учёта регистра', async () => {
        await service.save({ jobId: '1', description: 'Стек: NestJS и Postgres' });

        const found = await service.list({ page: 1, limit: 20, q: 'nestjs' });
        expect(found.items.map((item) => item.jobId)).toEqual(['1']);
    });

    // Агрегаторы публикуют одну вакансию под каждую страну, подставляя её имя
    // в первый абзац: точный content_hash расходится, вакансия одна.
    describe('похожие описания', () => {
        const boilerplate = Array.from(
            { length: 60 },
            (_, i) => `sentence number ${i} about node js distributed systems and p2p stack`,
        ).join('. ');

        const forCountry = (country: string) =>
            `Our partner is looking for a Senior Node.js Engineer based in ${country}. ${boilerplate}`;

        it('склеивает описания, различающиеся только подставленной локацией', async () => {
            await service.save({
                jobId: '1',
                company: 'Jobgether',
                description: forCountry('Canada'),
            });

            const duplicate = await service.save({
                jobId: '2',
                company: 'Jobgether',
                description: forCountry('United Kingdom'),
            });

            expect(duplicate).toEqual({ created: false, duplicate: true, canonicalJobId: '1' });

            const [{ count }] = await dataSource.query('SELECT COUNT(*) AS count FROM jobs');
            expect(count).toBe(1);
        });

        it('не склеивает разные вакансии одной компании', async () => {
            await service.save({
                jobId: '1',
                company: 'Jobgether',
                description: forCountry('Canada'),
            });

            const other = await service.save({
                jobId: '2',
                company: 'Jobgether',
                description: Array.from(
                    { length: 60 },
                    (_, i) => `paragraph ${i} about react frontend design systems and css tooling`,
                ).join('. '),
            });

            expect(other).toEqual({ created: true, duplicate: false, canonicalJobId: null });
        });

        it('не склеивает похожие описания у разных компаний', async () => {
            await service.save({
                jobId: '1',
                company: 'Jobgether',
                description: forCountry('Canada'),
            });

            const other = await service.save({
                jobId: '2',
                company: 'Globex',
                description: forCountry('United Kingdom'),
            });

            expect(other).toEqual({ created: true, duplicate: false, canonicalJobId: null });
        });

        // Иначе правка описания в уже сохранённой вакансии сделала бы её
        // дубликатом самой себя, и обновление перестало бы записываться.
        it('не считает вакансию дубликатом самой себя при обновлении', async () => {
            await service.save({
                jobId: '1',
                company: 'Jobgether',
                description: forCountry('Canada'),
            });

            const again = await service.save({
                jobId: '1',
                company: 'Jobgether',
                description: forCountry('United Kingdom'),
            });

            expect(again).toEqual({ created: false, duplicate: false, canonicalJobId: null });

            const [row] = await dataSource.query('SELECT description FROM jobs WHERE job_id = ?', [
                '1',
            ]);
            expect(row.description).toContain('United Kingdom');
        });

        // Канонической остаётся вакансия, увиденная первой, даже если похожих
        // в базе уже несколько.
        it('отдаёт самую раннюю из похожих как каноническую', async () => {
            await service.save({
                jobId: '1',
                company: 'Jobgether',
                description: forCountry('Canada'),
            });
            await service.save({
                jobId: '2',
                company: 'Jobgether',
                description: forCountry('Spain'),
            });

            const third = await service.save({
                jobId: '3',
                company: 'Jobgether',
                description: forCountry('Portugal'),
            });

            expect(third.canonicalJobId).toBe('1');
        });
    });
});
