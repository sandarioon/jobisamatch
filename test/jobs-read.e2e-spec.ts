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
        await dataSource.query('DELETE FROM jobs');
        await request(app.getHttpServer()).post('/jobs').send({
            jobId: '1',
            title: 'Backend Engineer',
            company: 'Acme',
            description: 'NestJS',
        });
        await request(app.getHttpServer()).post('/jobs').send({
            jobId: '2',
            title: 'Frontend Engineer',
            company: 'Globex',
            description: 'React',
        });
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

    // Тот же путь, что и юнит-регрессия на ulower, но через контроллер:
    // без UDF SQLite не приводит регистр кириллицы и запрос ничего не находит.
    it('GET /jobs ищет по кириллице без учёта регистра', async () => {
        await request(app.getHttpServer())
            .post('/jobs')
            .send({ jobId: '3', title: 'Разработчик Backend' })
            .expect(200);

        const response = await request(app.getHttpServer()).get('/jobs?q=РАЗРАБОТЧИК').expect(200);

        expect(response.body.items.map((item: { jobId: string }) => item.jobId)).toEqual(['3']);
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
