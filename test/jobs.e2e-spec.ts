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
        await dataSource.query('DELETE FROM jobs');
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

        expect(response.body).toEqual({ ok: true, jobId: '4321', created: true, duplicate: false });
    });

    it('на повторной отправке обновляет строку и отвечает created: false', async () => {
        await request(app.getHttpServer()).post('/jobs').send(payload).expect(200);
        const [before] = await dataSource.query('SELECT first_seen_at, updated_at FROM jobs');

        const second = await request(app.getHttpServer())
            .post('/jobs')
            .send({ ...payload, title: 'Senior Backend Engineer' })
            .expect(200);

        expect(second.body).toEqual({ ok: true, jobId: '4321', created: false, duplicate: false });

        const [after] = await dataSource.query('SELECT title, first_seen_at, updated_at FROM jobs');
        expect(after.title).toBe('Senior Backend Engineer');
        expect(after.first_seen_at).toBe(before.first_seen_at);
        expect(after.updated_at >= before.updated_at).toBe(true);

        const [{ count }] = await dataSource.query('SELECT COUNT(*) AS count FROM jobs');
        expect(count).toBe(1);
    });

    it('сохраняет вложенные и неизвестные поля', async () => {
        await request(app.getHttpServer()).post('/jobs').send(payload).expect(200);

        const [row] = await dataSource.query(
            'SELECT recruiter_name, applicants_count, pills, raw FROM jobs',
        );
        expect(row.recruiter_name).toBe('Jane Doe');
        expect(row.applicants_count).toBe(27);
        expect(JSON.parse(row.pills)).toEqual(['Remote', 'Full-time']);
        expect(JSON.parse(row.raw).somethingLinkedInAddedYesterday).toBe('keep me');
    });

    it('отвечает 400 без jobId', async () => {
        await request(app.getHttpServer()).post('/jobs').send({ title: 'No id' }).expect(400);
    });

    it('отвечает 400 на пустой jobId', async () => {
        await request(app.getHttpServer()).post('/jobs').send({ jobId: '   ' }).expect(400);
    });

    it('создаёт вакансию с applied = false', async () => {
        await request(app.getHttpServer()).post('/jobs').send(payload).expect(200);

        const [row] = await dataSource.query('SELECT applied FROM jobs');
        expect(row.applied).toBe(0);
    });

    it('создаёт вакансию без оценки релевантности', async () => {
        await request(app.getHttpServer()).post('/jobs').send(payload).expect(200);

        const [row] = await dataSource.query(
            'SELECT relevance_score, relevance_reasoning, relevance_scored_at FROM jobs',
        );
        expect(row.relevance_score).toBeNull();
        expect(row.relevance_reasoning).toBeNull();
        expect(row.relevance_scored_at).toBeNull();
    });

    it('не сбрасывает оценку релевантности при повторном сборе вакансии', async () => {
        await request(app.getHttpServer()).post('/jobs').send(payload).expect(200);
        await dataSource.query(
            `UPDATE jobs SET relevance_score = 0.85, relevance_reasoning = 'Стек совпадает',
             relevance_scored_at = '2026-08-21T00:00:00.000Z' WHERE job_id = ?`,
            [payload.jobId],
        );

        await request(app.getHttpServer())
            .post('/jobs')
            .send({ ...payload, title: 'Senior Backend Engineer' })
            .expect(200);

        const [row] = await dataSource.query(
            'SELECT relevance_score, relevance_reasoning, title FROM jobs',
        );
        expect(Number(row.relevance_score)).toBe(0.85);
        expect(row.relevance_reasoning).toBe('Стек совпадает');
        expect(row.title).toBe('Senior Backend Engineer');
    });

    it('отклоняет оценку релевантности вне диапазона 0..1', async () => {
        await request(app.getHttpServer()).post('/jobs').send(payload).expect(200);

        await expect(
            dataSource.query('UPDATE jobs SET relevance_score = 1.5 WHERE job_id = ?', [
                payload.jobId,
            ]),
        ).rejects.toThrow();
    });

    it('не сбрасывает applied при повторном сборе вакансии', async () => {
        await request(app.getHttpServer()).post('/jobs').send(payload).expect(200);
        await dataSource.query('UPDATE jobs SET applied = 1 WHERE job_id = ?', [payload.jobId]);

        await request(app.getHttpServer())
            .post('/jobs')
            .send({ ...payload, title: 'Senior Backend Engineer' })
            .expect(200);

        const [row] = await dataSource.query('SELECT applied, title FROM jobs');
        expect(row.applied).toBe(1);
        expect(row.title).toBe('Senior Backend Engineer');
    });
    // LinkedIn публикует одну и ту же вакансию отдельным job_id под каждый город:
    // различаются заголовок и локация, а тело объявления совпадает.
    describe('дубликаты по (company, описание)', () => {
        const described = {
            ...payload,
            description: 'We are hiring a backend engineer.\n\nStack: Node.js, PostgreSQL.',
        };

        it('не создаёт вторую строку и отвечает duplicate: true', async () => {
            await request(app.getHttpServer()).post('/jobs').send(described).expect(200);

            const response = await request(app.getHttpServer())
                .post('/jobs')
                .send({
                    ...described,
                    jobId: '4322',
                    title: 'Backend Engineer - Hanoi, Vietnam',
                    location: 'Hanoi, Vietnam',
                })
                .expect(200);

            expect(response.body).toEqual({
                ok: true,
                jobId: '4322',
                created: false,
                duplicate: true,
                canonicalJobId: '4321',
            });

            const [{ count }] = await dataSource.query('SELECT COUNT(*) AS count FROM jobs');
            expect(count).toBe(1);
        });

        it('считает дубликатом описание с нераскрытым хвостом «… more»', async () => {
            await request(app.getHttpServer()).post('/jobs').send(described).expect(200);

            const response = await request(app.getHttpServer())
                .post('/jobs')
                .send({
                    ...described,
                    jobId: '4322',
                    description: `${described.description}\n… more`,
                })
                .expect(200);

            expect(response.body.duplicate).toBe(true);
            expect(response.body.canonicalJobId).toBe('4321');
        });

        it('не склеивает одинаковые описания у разных компаний', async () => {
            await request(app.getHttpServer()).post('/jobs').send(described).expect(200);

            const response = await request(app.getHttpServer())
                .post('/jobs')
                .send({ ...described, jobId: '4322', company: 'Globex' })
                .expect(200);

            expect(response.body).toEqual({
                ok: true,
                jobId: '4322',
                created: true,
                duplicate: false,
            });
        });

        it('не склеивает вакансии без описания', async () => {
            await request(app.getHttpServer()).post('/jobs').send(payload).expect(200);

            const response = await request(app.getHttpServer())
                .post('/jobs')
                .send({ ...payload, jobId: '4322' })
                .expect(200);

            expect(response.body.duplicate).toBe(false);

            const [{ count }] = await dataSource.query('SELECT COUNT(*) AS count FROM jobs');
            expect(count).toBe(2);
        });

        it('повторная отправка того же job_id остаётся обычным обновлением', async () => {
            await request(app.getHttpServer()).post('/jobs').send(described).expect(200);

            const response = await request(app.getHttpServer())
                .post('/jobs')
                .send({ ...described, title: 'Senior Backend Engineer' })
                .expect(200);

            expect(response.body).toEqual({
                ok: true,
                jobId: '4321',
                created: false,
                duplicate: false,
            });
        });
    });
});
