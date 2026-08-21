import { Check, Column, Entity, Index, PrimaryColumn } from 'typeorm';

// SQLite не знает таймзон и хранит дату текстом. ISO-8601 в UTC сортируется
// лексикографически так же, как хронологически, поэтому ORDER BY updated_at
// продолжает работать без изменений.
const isoDate = {
    to: (value: Date | null | undefined) => (value ? value.toISOString() : null),
    from: (value: string | null) => (value == null ? null : new Date(value)),
};

@Entity('jobs')
@Check(
    'CHK_jobs_relevance_score_range',
    '"relevance_score" IS NULL OR ("relevance_score" >= 0 AND "relevance_score" <= 1)',
)
@Index('UQ_jobs_company_content_hash', ['company', 'contentHash'], {
    unique: true,
    where: '"company" IS NOT NULL AND "description" IS NOT NULL AND "description" <> \'\'',
})
export class Job {
    @PrimaryColumn({ name: 'job_id', type: 'varchar' })
    jobId: string;

    @Column({ type: 'text', nullable: true })
    url: string | null;

    @Column({ type: 'text', nullable: true })
    title: string | null;

    @Index('IDX_jobs_company')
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

    // LinkedIn отдаёт дату в свободном формате («2 weeks ago») — хранится как есть.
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

    @Column({ type: 'simple-json', nullable: true })
    pills: unknown;

    @Column({ name: 'primary_description_raw', type: 'text', nullable: true })
    primaryDescriptionRaw: string | null;

    @Column({ name: 'page_url', type: 'text', nullable: true })
    pageUrl: string | null;

    @Column({ type: 'text', nullable: true })
    source: string | null;

    @Column({ name: 'collected_at', type: 'text', nullable: true })
    collectedAt: string | null;

    @Column({ name: 'first_seen_at', type: 'text', transformer: isoDate })
    firstSeenAt: Date;

    @Index('IDX_jobs_updated_at')
    @Column({ name: 'updated_at', type: 'text', transformer: isoDate })
    updatedAt: Date;

    @Column({ type: 'simple-json' })
    raw: Record<string, unknown>;

    // Раньше колонку считал Postgres. В SQLite нет md5, поэтому хеш считает
    // приложение в toJobRow(): единственная точка записи в jobs. Пара
    // (company, content_hash) покрыта частичным UNIQUE-индексом — так
    // отсекаются вакансии, которые LinkedIn публикует отдельным job_id под
    // каждый город.
    @Column({ name: 'content_hash', type: 'text', nullable: true })
    contentHash: string | null;

    // Не входит в JOB_COLUMNS: при вставке ставится дефолт, при пересборе
    // вакансии колонка не участвует в UPDATE и отметка не теряется.
    @Column({ type: 'boolean', default: false })
    applied: boolean;

    // Оценка релевантности вакансии от AI: 0 — не подходит, 1 — идеально
    // подходит. NULL означает «ещё не оценивали». Как и applied, поля оценки
    // не входят в JOB_COLUMNS и переживают повторный сбор вакансии.
    @Index('IDX_jobs_relevance_score')
    @Column({ name: 'relevance_score', type: 'real', nullable: true })
    relevanceScore: number | null;

    @Column({ name: 'relevance_reasoning', type: 'text', nullable: true })
    relevanceReasoning: string | null;

    @Column({ name: 'relevance_scored_at', type: 'text', nullable: true, transformer: isoDate })
    relevanceScoredAt: Date | null;
}
