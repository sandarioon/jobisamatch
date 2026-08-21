import type { Database } from 'better-sqlite3';
import { DataSourceOptions } from 'typeorm';
import { Job } from '../jobs/entities/job.entity';
import { InitSqlite1787200000000 } from '../migrations/1787200000000-InitSqlite';
import { databasePath } from './user-data';

// Чистая функция: не трогает файловую систему. Каталог должен существовать
// заранее — об этом заботятся точки инициализации (main.ts, typeorm-cli.ts),
// а не сам билдер опций, иначе простой импорт модуля создавал бы ~/.jobisamatch.
export function buildDataSourceOptions(): DataSourceOptions {
    return {
        type: 'better-sqlite3',
        database: databasePath(),
        entities: [Job],
        // Миграции перечислены классами, а не глобом: собранный dist не смог бы
        // разрезолвить .ts-путь, а у пользователя нет ни исходников, ни CLI.
        migrations: [InitSqlite1787200000000],
        // У пользователя нет отдельного шага «прогнать миграции» — схема
        // доводится до актуальной при каждом запуске приложения.
        migrationsRun: true,
        synchronize: false,
        logging: false,
        prepareDatabase: (db: Database) => {
            db.pragma('journal_mode = WAL');
            // SQLite приводит регистр только для латиницы: 'Разработчик' LIKE
            // '%разработчик%' даёт 0. Поиск по title и description идёт через
            // эту функцию, иначе русские запросы молча ничего не находят.
            db.function('ulower', { deterministic: true }, (value: unknown) =>
                value === null || value === undefined ? null : String(value).toLowerCase(),
            );
        },
    };
}
