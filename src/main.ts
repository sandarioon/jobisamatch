import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { LoggingInterceptor } from './common/logging.interceptor';
import { ensureUserDataDir } from './config/user-data';

async function bootstrap(): Promise<void> {
    // Каталог должен существовать до того, как TypeOrmModule (внутри AppModule)
    // откроет файл БД: better-sqlite3 создаёт файл, но не родительский каталог.
    ensureUserDataDir();

    const app = await NestFactory.create(AppModule);
    const config = app.get(ConfigService);

    // whitelist: false — LinkedIn присылает поля, которых нет в DTO,
    // и они должны целиком попасть в колонку raw.
    app.useGlobalPipes(
        new ValidationPipe({
            whitelist: false,
            transform: true,
            transformOptions: { enableImplicitConversion: false },
        }),
    );
    app.useGlobalInterceptors(new LoggingInterceptor());

    const port = Number(config.get<string>('PORT', '3030'));
    const host = config.get<string>('HOST', '127.0.0.1');

    await app.listen(port, host);
    console.log(`LinkedIn collector backend listening on http://${host}:${port}`);
    console.log(`Point the userscript at http://${host}:${port}/jobs`);
}

void bootstrap();
