import { SIMILARITY_THRESHOLD, descriptionSimilarity } from './similarity';

// Шаблон агрегатора: одна и та же вакансия, страна подставлена в первый абзац.
const BOILERPLATE = Array.from(
    { length: 60 },
    (_, i) => `sentence number ${i} about node js distributed systems and peer to peer stack`,
).join('. ');

const CANADA = `Our partner is looking for a Senior Node.js Software Engineer based in Canada. ${BOILERPLATE}`;
const UNITED_KINGDOM = `Our partner is looking for a Senior Node.js Software Engineer based in United Kingdom. ${BOILERPLATE}`;

describe('descriptionSimilarity', () => {
    it('даёт 1 для одинаковых описаний', () => {
        expect(descriptionSimilarity(CANADA, CANADA)).toBe(1);
    });

    // Ровно тот дубль, ради которого всё затевалось: md5 расходится, склейка нет.
    it('считает дублем описания, различающиеся только подставленной локацией', () => {
        expect(descriptionSimilarity(CANADA, UNITED_KINGDOM)).toBeGreaterThanOrEqual(
            SIMILARITY_THRESHOLD,
        );
    });

    it('не склеивает две разные вакансии', () => {
        const other = Array.from(
            { length: 60 },
            (_, i) => `paragraph ${i} describing react frontend design systems and css tooling`,
        ).join('. ');

        expect(descriptionSimilarity(CANADA, other)).toBeLessThan(SIMILARITY_THRESHOLD);
    });

    it('игнорирует хвост «… more» и разницу в пробелах и регистре', () => {
        expect(descriptionSimilarity(CANADA, `${CANADA.toUpperCase()}\n\n… more`)).toBe(1);
    });

    it('даёт 0, когда одно из описаний пустое', () => {
        expect(descriptionSimilarity('', CANADA)).toBe(0);
        expect(descriptionSimilarity(CANADA, '')).toBe(0);
    });

    // Короткие описания не должны схлопываться из-за общей вводной фразы.
    it('не считает дублем короткие описания с общим началом', () => {
        expect(
            descriptionSimilarity(
                'We are looking for a backend engineer',
                'We are looking for a frontend designer',
            ),
        ).toBeLessThan(SIMILARITY_THRESHOLD);
    });
});
