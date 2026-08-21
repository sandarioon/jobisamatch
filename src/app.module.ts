import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { buildDataSourceOptions } from './config/data-source';
import { HealthModule } from './health/health.module';
import { JobsModule } from './jobs/jobs.module';

@Module({
    imports: [
        // В e2e переменные приходят из test/setup-e2e.ts; чтение .env их бы перебило.
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: process.env.NODE_ENV === 'test' }),
        TypeOrmModule.forRootAsync({
            useFactory: () => buildDataSourceOptions(),
        }),
        JobsModule,
        HealthModule,
    ],
})
export class AppModule {}
