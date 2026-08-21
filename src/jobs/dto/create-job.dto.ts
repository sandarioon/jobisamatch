import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreateJobDto {
    @Transform(({ value }) => {
        if (typeof value === 'number') return String(value);
        if (typeof value === 'string') return value.trim();
        return value;
    })
    @IsString()
    @IsNotEmpty()
    jobId: string;

    @IsOptional()
    @IsString()
    url?: string;

    @IsOptional()
    @IsString()
    title?: string;

    @IsOptional()
    @IsString()
    company?: string;

    // Неизвестные поля LinkedIn должны пережить class-transformer и попасть в raw.
    [key: string]: unknown;
}
