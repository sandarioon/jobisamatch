import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// Всё состояние пользователя лежит в одном каталоге: база, резюме, критерии
// отбора. Путь строится через homedir(), а не через «~», иначе он не разрешится
// на Windows. JOBISAMATCH_HOME переопределяет каталог — на этом держатся тесты.
export function userDataDir(): string {
    return process.env.JOBISAMATCH_HOME ?? join(homedir(), '.jobisamatch');
}

export function databasePath(): string {
    return join(userDataDir(), 'jobs.db');
}

export function ensureUserDataDir(): string {
    const dir = userDataDir();
    mkdirSync(dir, { recursive: true });

    return dir;
}
