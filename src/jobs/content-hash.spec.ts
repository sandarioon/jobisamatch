import { jobsContentHash } from './content-hash';

describe('jobsContentHash', () => {
    it('считает md5 от пустой строки для NULL и undefined', () => {
        expect(jobsContentHash(null)).toBe('d41d8cd98f00b204e9800998ecf8427e');
        expect(jobsContentHash(undefined)).toBe('d41d8cd98f00b204e9800998ecf8427e');
        expect(jobsContentHash('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    });

    it('схлопывает любые пробельные последовательности в один пробел', () => {
        expect(jobsContentHash('a  b')).toBe('0cc9cd4dd26c5137b675a0d819cb9ab0');
        expect(jobsContentHash('a\n\nb')).toBe('0cc9cd4dd26c5137b675a0d819cb9ab0');
        expect(jobsContentHash('a\tb')).toBe('0cc9cd4dd26c5137b675a0d819cb9ab0');
    });

    // LinkedIn обрывает описание нераскрытой карточки хвостом «… more».
    // Без его срезания одна и та же вакансия давала бы два разных хеша.
    it('срезает хвост «… more» в конце', () => {
        expect(jobsContentHash('text … more')).toBe('1cb251ec0d568de6a929b520c4aed8d1');
        expect(jobsContentHash('text\n… more')).toBe('1cb251ec0d568de6a929b520c4aed8d1');
        expect(jobsContentHash('text')).toBe('1cb251ec0d568de6a929b520c4aed8d1');
    });

    it('не трогает «more» в середине текста', () => {
        expect(jobsContentHash('text … more inside')).not.toBe('1cb251ec0d568de6a929b520c4aed8d1');
    });

    it('работает с кириллицей', () => {
        expect(jobsContentHash('Backend  Engineer в Acme')).toBe(
            'c348a192ac266fabf8d1f7fbd9b03016',
        );
    });

    // JS \s шире, чем POSIX [[:space:]] у прежней Postgres-функции, поэтому
    // схлопываем даже &nbsp;. Это осознанно: Postgres удалён, сверять хеши
    // больше не с чем, а для HTML-текста LinkedIn совпадение NBSP и пробела
    // даёт правильное дедупирование.
    it('схлопывает неразрывный пробел как обычный пробел', () => {
        expect(jobsContentHash('a b')).toBe('0cc9cd4dd26c5137b675a0d819cb9ab0');
    });

    it('идемпотентен на уже нормализованном тексте', () => {
        const once = jobsContentHash('a b');
        expect(jobsContentHash('a b')).toBe(once);
    });
});
