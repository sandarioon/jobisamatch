import { createHash } from 'node:crypto';

// Дословный порт Postgres-функции jobs_content_hash(), которая раньше считала
// эту колонку в базе: SQLite не умеет md5 и не даёт объявить пользовательскую
// функцию внутри generated-колонки, поэтому хеш считает приложение.
// Порядок шагов важен: сначала срезается хвост «… more», которым LinkedIn
// обрывает описание нераскрытой карточки, и только потом схлопываются пробелы.
export function jobsContentHash(description: string | null | undefined): string {
    const normalized = (description ?? '').replace(/\s*…\s*more\s*$/u, '').replace(/\s+/gu, ' ');

    return createHash('md5').update(normalized, 'utf8').digest('hex');
}
