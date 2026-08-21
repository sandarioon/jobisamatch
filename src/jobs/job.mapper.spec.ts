import { JOB_COLUMNS, toJobRow } from './job.mapper';

describe('toJobRow', () => {
    const now = new Date('2026-08-19T10:00:00.000Z');

    it('раскладывает плоские поля по колонкам', () => {
        const row = toJobRow(
            {
                jobId: '4321',
                title: 'Backend Engineer',
                company: 'Acme',
                companyUrl: 'https://x/company/acme',
            },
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
        expect(
            toJobRow({ jobId: '1', applicantsCount: 'over 100' }, now).applicants_count,
        ).toBeNull();
        expect(toJobRow({ jobId: '1' }, now).applicants_count).toBeNull();
    });

    it('раскладывает вложенный recruiter по трём колонкам', () => {
        const row = toJobRow(
            {
                jobId: '1',
                recruiter: {
                    name: 'Jane Doe',
                    profileUrl: 'https://x/in/jane',
                    headline: 'Tech Recruiter',
                },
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

        expect(row.first_seen_at).toBe(now.toISOString());
        expect(row.updated_at).toBe(now.toISOString());
    });

    it('пишет даты ISO-строками, а не объектами Date', () => {
        const row = toJobRow({ jobId: '1' }, now);

        expect(row.first_seen_at).toBe('2026-08-19T10:00:00.000Z');
        expect(row.updated_at).toBe('2026-08-19T10:00:00.000Z');
    });

    it('считает content_hash по описанию', () => {
        const row = toJobRow({ jobId: '1', description: 'text … more' }, now);

        expect(row.content_hash).toBe('1cb251ec0d568de6a929b520c4aed8d1');
    });

    // Дубликат ловится по паре (company, content_hash), поэтому у вакансии
    // без описания хеш всё равно должен быть заполнен — от пустой строки.
    it('считает content_hash от пустой строки, когда описания нет', () => {
        const row = toJobRow({ jobId: '1' }, now);

        expect(row.content_hash).toBe('d41d8cd98f00b204e9800998ecf8427e');
    });

    it('включает content_hash в список колонок', () => {
        expect(JOB_COLUMNS).toContain('content_hash');
    });

    it('возвращает значение для каждой колонки из JOB_COLUMNS', () => {
        const row = toJobRow({ jobId: '1' }, now);

        for (const column of JOB_COLUMNS) {
            expect(Object.prototype.hasOwnProperty.call(row, column)).toBe(true);
        }
        expect(Object.keys(row)).toHaveLength(JOB_COLUMNS.length);
    });

    // applied живёт по правилам БД: дефолт при вставке, неприкосновенность при
    // обновлении. Попадание в JOB_COLUMNS означало бы сброс флага при пересборе.
    it('не включает applied в набор колонок для upsert', () => {
        expect(JOB_COLUMNS).not.toContain('applied');
    });

    // Оценка релевантности живёт по тем же правилам: её ставит AI, повторный
    // сбор вакансии не должен её обнулять.
    it('не включает колонки оценки релевантности в набор колонок для upsert', () => {
        expect(JOB_COLUMNS).not.toContain('relevance_score');
        expect(JOB_COLUMNS).not.toContain('relevance_reasoning');
        expect(JOB_COLUMNS).not.toContain('relevance_scored_at');
    });
});
