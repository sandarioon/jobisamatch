import { jobsContentHash } from './content-hash';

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
    'content_hash',
] as const;

export type JobColumn = (typeof JOB_COLUMNS)[number];

export type JobRow = Record<JobColumn, string | number | null>;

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
        payload.recruiter &&
        typeof payload.recruiter === 'object' &&
        !Array.isArray(payload.recruiter)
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
        first_seen_at: now.toISOString(),
        updated_at: now.toISOString(),
        raw: JSON.stringify(payload),
        // Хеш раньше считала база generated-колонкой; в SQLite его считает
        // приложение, и toJobRow — единственное место, где это происходит.
        content_hash: jobsContentHash(str(payload.description)),
    };
}
