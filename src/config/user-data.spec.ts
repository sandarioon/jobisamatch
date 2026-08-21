import { existsSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { databasePath, ensureUserDataDir, userDataDir } from './user-data';

describe('user-data', () => {
    const original = process.env.JOBISAMATCH_HOME;

    afterEach(() => {
        if (original === undefined) delete process.env.JOBISAMATCH_HOME;
        else process.env.JOBISAMATCH_HOME = original;
    });

    it('по умолчанию живёт в ~/.jobisamatch', () => {
        delete process.env.JOBISAMATCH_HOME;
        expect(userDataDir()).toBe(join(homedir(), '.jobisamatch'));
    });

    // На это переопределение опираются все тесты, иначе они писали бы
    // в реальный каталог пользователя.
    it('уважает JOBISAMATCH_HOME', () => {
        process.env.JOBISAMATCH_HOME = '/tmp/jobisamatch-test';
        expect(userDataDir()).toBe('/tmp/jobisamatch-test');
        expect(databasePath()).toBe('/tmp/jobisamatch-test/jobs.db');
    });

    it('создаёт каталог, если его нет', () => {
        const dir = join(tmpdir(), `jobisamatch-unit-${process.pid}`);
        rmSync(dir, { recursive: true, force: true });
        process.env.JOBISAMATCH_HOME = dir;

        expect(ensureUserDataDir()).toBe(dir);
        expect(existsSync(dir)).toBe(true);

        rmSync(dir, { recursive: true, force: true });
    });
});
