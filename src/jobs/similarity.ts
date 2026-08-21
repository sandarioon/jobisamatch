// Точный content_hash ловит только побайтово одинаковые описания. Агрегаторы
// вроде Jobgether публикуют одну вакансию под каждую страну, подставляя её имя
// в первый абзац: md5 расходится, вакансия одна. Поэтому перед записью описание
// сравнивается с уже сохранёнными по мере Жаккара на словных 5-граммах —
// одно изменённое слово из семисот ломает пять шинглов и оставляет меру у 0.99,
// а по-настоящему разные тексты не дотягивают и до половины порога.
export const SHINGLE_SIZE = 5;
export const SIMILARITY_THRESHOLD = 0.9;

// Нормализация шире, чем у jobsContentHash: там хеш должен совпадать с точностью
// до пробелов, здесь регистр и пунктуация только мешают.
export function normalizeForSimilarity(description: string | null | undefined): string {
    return (description ?? '')
        .replace(/\s*…\s*more\s*$/u, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

// Для текста короче окна берём одно окно из всех слов, иначе множество вышло бы
// пустым и любые два коротких описания оказались бы одинаковыми.
export function shingles(normalized: string): Set<string> {
    const words = normalized === '' ? [] : normalized.split(' ');
    const size = Math.min(SHINGLE_SIZE, words.length);
    const result = new Set<string>();

    for (let i = 0; i + size <= words.length; i += 1) {
        result.add(words.slice(i, i + size).join(' '));
    }

    return result;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
    if (a.size === 0 || b.size === 0) return 0;

    let intersection = 0;
    for (const shingle of a) {
        if (b.has(shingle)) intersection += 1;
    }

    return intersection / (a.size + b.size - intersection);
}

export function descriptionSimilarity(
    left: string | null | undefined,
    right: string | null | undefined,
): number {
    return jaccard(shingles(normalizeForSimilarity(left)), shingles(normalizeForSimilarity(right)));
}
