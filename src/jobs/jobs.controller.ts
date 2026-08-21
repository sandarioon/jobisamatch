import {
    Body,
    Controller,
    Get,
    HttpCode,
    Logger,
    NotFoundException,
    Param,
    Post,
    Query,
} from '@nestjs/common';
import { CreateJobDto } from './dto/create-job.dto';
import { ListJobsDto } from './dto/list-jobs.dto';
import { Job } from './entities/job.entity';
import { JobsService } from './jobs.service';

@Controller('jobs')
export class JobsController {
    private readonly logger = new Logger(JobsController.name);

    constructor(private readonly jobsService: JobsService) {}

    // 200, а не дефолтный для NestJS 201: userscript уже написан под текущий ответ.
    @Post()
    @HttpCode(200)
    async create(@Body() dto: CreateJobDto): Promise<{
        ok: true;
        jobId: string;
        created: boolean;
        duplicate: boolean;
        canonicalJobId?: string | null;
    }> {
        const payload = { ...dto } as Record<string, unknown>;
        const { created, duplicate, canonicalJobId } = await this.jobsService.save(payload);

        const what =
            `${dto.jobId} — ${dto.title || '(no title)'}` +
            `${dto.company ? ' @ ' + dto.company : ''}`;

        // Дубликат — не ошибка: userscript отработал корректно, просто эта же
        // вакансия уже лежит под другим job_id. Ответ остаётся успешным.
        this.logger.log(
            duplicate
                ? `dup     ${what} → ${canonicalJobId ?? 'unknown'}`
                : `${created ? 'saved  ' : 'updated'} ${what}`,
        );

        return duplicate
            ? { ok: true, jobId: dto.jobId, created: false, duplicate: true, canonicalJobId }
            : { ok: true, jobId: dto.jobId, created, duplicate: false };
    }

    @Get()
    list(@Query() dto: ListJobsDto) {
        return this.jobsService.list(dto);
    }

    // Объявлен после @Get(), иначе параметрический маршрут перехватил бы корневой.
    @Get(':jobId')
    async findOne(@Param('jobId') jobId: string): Promise<Job> {
        const job = await this.jobsService.findOne(jobId);

        if (!job) {
            throw new NotFoundException(`Job ${jobId} not found`);
        }

        return job;
    }
}
