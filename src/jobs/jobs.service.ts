import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ListJobsDto } from './dto/list-jobs.dto';
import { Job } from './entities/job.entity';
import { JOB_COLUMNS, JobRow, toJobRow } from './job.mapper';
import { SIMILARITY_THRESHOLD, jaccard, normalizeForSimilarity, shingles } from './similarity';

const IMMUTABLE_COLUMNS = new Set<string>(['job_id', 'first_seen_at']);

const INSERT_COLUMNS = JOB_COLUMNS.map((column) => `"${column}"`).join(', ');
const PLACEHOLDERS = JOB_COLUMNS.map(() => '?').join(', ');
const UPDATE_ASSIGNMENTS = JOB_COLUMNS.filter((column) => !IMMUTABLE_COLUMNS.has(column))
    .map((column) => `"${column}" = EXCLUDED."${column}"`)
    .join(', ');

const UPSERT_SQL = `
INSERT INTO jobs (${INSERT_COLUMNS})
VALUES (${PLACEHOLDERS})
ON CONFLICT ("job_id") DO UPDATE SET ${UPDATE_ASSIGNMENTS}
`;

// В Postgres вставку от обновления отличала системная колонка xmax, в SQLite её
// нет: UPSERT в обоих случаях отдаёт одну изменённую строку. Сравнивать
// first_seen_at с переданным «сейчас» нельзя — ISO-строка хранит миллисекунды,
// и повторное сохранение внутри той же миллисекунды выглядело бы вставкой.
// Поэтому наличие строки проверяется отдельным запросом по первичному ключу.
const EXISTS_SQL = `SELECT 1 FROM jobs WHERE "job_id" = ? LIMIT 1`;

const UNIQUE_VIOLATION = 'SQLITE_CONSTRAINT_UNIQUE';
// Имени индекса SQLite в ошибке не отдаёт, зато перечисляет колонки:
// «UNIQUE constraint failed: jobs.company, jobs.content_hash». Нарушение
// первичного ключа выглядело бы как jobs.job_id, поэтому проверка различает их.
const DEDUP_COLUMN = 'jobs.content_hash';

// Точный content_hash ловит только побайтово совпадающие описания, а агрегаторы
// публикуют одну вакансию под каждую страну, подставляя её имя в первый абзац.
// Поэтому перед записью описание сравнивается с уже сохранёнными у той же
// компании. Кандидаты отсекаются по длине: при мере Жаккара выше порога размеры
// текстов не могут расходиться сильно, и запас вдвое заведомо не отбрасывает
// настоящий дубль, но убирает почти весь скан у крупных агрегаторов.
const LENGTH_RATIO = 0.5;

// «job_id IS NOT ?» вместо «<>»: у вакансии без jobId сравнение с NULL дало бы
// NULL, и запрос молча вернул бы пустой список кандидатов.
const SIMILAR_CANDIDATES_SQL = `
SELECT "job_id", "description"
FROM jobs
WHERE "company" = ?
  AND "job_id" IS NOT ?
  AND "description" IS NOT NULL
  AND length("description") BETWEEN ? AND ?
ORDER BY "first_seen_at", "job_id"
`;

const CANONICAL_SQL = `
SELECT "job_id"
FROM jobs
WHERE "company" = ? AND "content_hash" = ?
ORDER BY "first_seen_at", "job_id"
LIMIT 1
`;

// TypeORM оборачивает ошибку драйвера в QueryFailedError, копируя его поля на
// себя, но версии ведут себя по-разному — поэтому проверяются оба уровня.
function isDedupViolation(error: unknown): boolean {
    const candidates = [error, (error as { driverError?: unknown })?.driverError];

    return candidates.some((candidate) => {
        const sqlite = candidate as { code?: string; message?: string } | undefined;
        return sqlite?.code === UNIQUE_VIOLATION && (sqlite?.message ?? '').includes(DEDUP_COLUMN);
    });
}

export interface SaveResult {
    created: boolean;
    duplicate: boolean;
    canonicalJobId: string | null;
}

@Injectable()
export class JobsService {
    constructor(
        @InjectDataSource() private readonly dataSource: DataSource,
        @InjectRepository(Job) private readonly jobs: Repository<Job>,
    ) {}

    // Возвращает job_id самой ранней похожей вакансии той же компании или null.
    // Себя из выборки исключаем: иначе правка описания в уже сохранённой строке
    // сделала бы её дубликатом самой себя и обновление перестало бы записываться.
    private async findSimilar(row: JobRow): Promise<string | null> {
        if (row.company === null || row.description === null) return null;

        const description = String(row.description);
        const candidates: Array<{ job_id: string; description: string }> =
            await this.dataSource.query(SIMILAR_CANDIDATES_SQL, [
                row.company,
                row.job_id,
                Math.floor(description.length * LENGTH_RATIO),
                Math.ceil(description.length / LENGTH_RATIO),
            ]);

        const incoming = shingles(normalizeForSimilarity(description));

        for (const candidate of candidates) {
            const stored = shingles(normalizeForSimilarity(candidate.description));
            if (jaccard(incoming, stored) >= SIMILARITY_THRESHOLD) return candidate.job_id;
        }

        return null;
    }

    async save(payload: Record<string, unknown>): Promise<SaveResult> {
        const row = toJobRow(payload, new Date());
        const values = JOB_COLUMNS.map((column) => row[column]);

        // Похожую вакансию ищем до записи: строку дубликата не пишем вовсе,
        // побеждает увиденная первой — так же, как при точном совпадении.
        const similar = await this.findSimilar(row);
        if (similar !== null) {
            return { created: false, duplicate: true, canonicalJobId: similar };
        }

        try {
            // Проверка и запись не завёрнуты в транзакцию намеренно: у драйвера
            // одно соединение, и параллельные BEGIN друг друга ломают. Гонка
            // между двумя сохранениями одного job_id исказит только признак
            // created в ответе — данные обе ветки UPSERT пишут одинаково.
            const existing = await this.dataSource.query(EXISTS_SQL, [row.job_id]);
            await this.dataSource.query(UPSERT_SQL, values);

            return { created: existing.length === 0, duplicate: false, canonicalJobId: null };
        } catch (error) {
            if (!isDedupViolation(error)) throw error;

            // Дубликат не пишем вовсе: побеждает вакансия, увиденная первой.
            // Клиенту это не ошибка — он своё дело сделал, строка уже есть.
            const canonical = await this.dataSource.query(CANONICAL_SQL, [
                row.company,
                row.content_hash,
            ]);

            return {
                created: false,
                duplicate: true,
                canonicalJobId: canonical[0]?.job_id ?? null,
            };
        }
    }

    async list(
        dto: ListJobsDto,
    ): Promise<{ items: Job[]; total: number; page: number; limit: number }> {
        const query = this.jobs.createQueryBuilder('job');

        if (dto.company) {
            query.andWhere('job.company = :company', { company: dto.company });
        }

        if (dto.q) {
            query.andWhere(
                '(ulower(job.title) LIKE ulower(:q) OR ulower(job.description) LIKE ulower(:q))',
                { q: `%${dto.q}%` },
            );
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
}
