import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildDataSourceOptions } from './data-source';

describe('buildDataSourceOptions', () => {
    const original = process.env.JOBISAMATCH_HOME;

    afterEach(() => {
        if (original === undefined) delete process.env.JOBISAMATCH_HOME;
        else process.env.JOBISAMATCH_HOME = original;
    });

    // Конфиг не должен трогать файловую систему при импорте и вызове — иначе
    // простой require() этого модуля создавал бы ~/.jobisamatch на диске
    // разработчика (это уже случалось: см. отчёт по Задаче 2). Каталог создают
    // только точки инициализации (main.ts, typeorm-cli.ts).
    it('не создаёт каталог пользователя как побочный эффект', () => {
        const dir = join(tmpdir(), `jobisamatch-pure-${process.pid}`);
        rmSync(dir, { recursive: true, force: true });
        process.env.JOBISAMATCH_HOME = dir;

        buildDataSourceOptions();

        expect(existsSync(dir)).toBe(false);
    });

    it('поднимается на better-sqlite3 в каталоге пользователя', () => {
        process.env.JOBISAMATCH_HOME = '/tmp/jobisamatch-opts';
        const options = buildDataSourceOptions();

        expect(options.type).toBe('better-sqlite3');
        expect(options).toMatchObject({
            database: '/tmp/jobisamatch-opts/jobs.db',
            synchronize: false,
            migrationsRun: true,
        });
    });

    // SQLite сравнивает регистр только для латиницы, поэтому поиск по русским
    // названиям без этой функции молча ничего не находит.
    it('регистрирует ulower на соединении', () => {
        const registered: Array<[string, unknown]> = [];
        const db = {
            pragma: () => undefined,
            function: (name: string, _options: unknown, fn: unknown) => registered.push([name, fn]),
        };

        const options = buildDataSourceOptions() as {
            prepareDatabase: (db: unknown) => void;
        };
        options.prepareDatabase(db);

        const ulower = registered.find(([name]) => name === 'ulower');
        expect(ulower).toBeDefined();

        const fn = ulower![1] as (value: unknown) => string | null;
        expect(fn('Разработчик')).toBe('разработчик');
        expect(fn(null)).toBeNull();
    });
});
