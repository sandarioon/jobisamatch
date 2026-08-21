import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.NODE_ENV = 'test';
// Каждый файл тестов получает свой каталог: базу не нужно чистить между
// прогонами, а параллельные файлы не дерутся за один и тот же jobs.db.
process.env.JOBISAMATCH_HOME = mkdtempSync(join(tmpdir(), 'jobisamatch-e2e-'));
