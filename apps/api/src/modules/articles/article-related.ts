import { foldVi } from './article-seo-prompt';

/** Phần của một bài mà việc chấm điểm liên quan cần đọc. */
export interface RelatedSignals {
  title: string;
  focusKeyword: string | null;
  topicId: string | null;
  productIds: readonly string[];
}

const TOPIC_POINTS = 3;
const PRODUCT_POINTS = 2;
const PHRASE_POINTS = 2;
/** Mỗi loại tín hiệu tính nhiều nhất hai lần: hai bài gắn cùng cả dãy sản phẩm không được lấn át mọi bài khác. */
const SIGNAL_MAX = 2;
/** Cùng chủ đề là đủ; khác chủ đề thì cần hai tín hiệu (hai món chung, hai cụm từ chung, hoặc một món và một cụm). */
export const RELATED_MIN_SCORE = 3;

const TONE_ON_LAST_VOWEL = /([ou])([aey])([\u0300\u0301\u0303\u0309\u0323])(?![a-z])/g;
/** Chữ thường, còn dấu, một cách đặt dấu thanh duy nhất ("hoá" và "hóa" là một). */
const canonical = (s: string): string => s.toLowerCase().normalize('NFD').replace(TONE_ON_LAST_VOWEL, '$1$3$2').normalize('NFC');

/** Người soạn hay gõ từ khoá không dấu: đoạn không có dấu nào thì so bằng chữ đã bỏ dấu. */
const isPlain = (text: string): boolean => foldVi(text) === text;

const wordSet = (words: string) => {
  const list = canonical(words).split(' ');
  return { accented: new Set(list), plain: new Set(list.map(foldVi)) };
};

/** Từ có ở mọi loại bài. So khi còn dấu để "về" không kéo theo "vệ" trong "vệ sinh". */
const GENERIC_WORDS = wordSet(
  'là và của cho khi các những một trong theo với gì nào có không thế như về từ để đến được cần bao nhiêu mỗi ngày cách hướng dẫn gợi ý lưu việc vì sao điều biết chưa sản phẩm nhà chất trước sau hay hoặc ra ít nhất dùng làm loại cùng nhau này đó khác nhưng cũng',
);
const GENERIC_PHRASES: ReadonlySet<string> = new Set(['thoi quen', 'an uong', 'quan trong', 'tham khao']);

/**
 * Cụm hai tiếng liền nhau đã bỏ dấu. Từ tiếng Việt phần lớn có hai tiếng, còn tiếng đơn đã bỏ dấu thì nhập nhằng ("nấm" và "năm", "tẩy" và "tay").
 * Dấu câu ngắt cụm.
 */
function phrases(a: RelatedSignals): Set<string> {
  const out = new Set<string>();
  for (const text of [a.title, a.focusKeyword ?? '']) {
    const clean = canonical(text);
    const generic = isPlain(clean) ? GENERIC_WORDS.plain : GENERIC_WORDS.accented;
    for (const segment of clean.split(/[^\p{L}\p{N}\s]+/u)) {
      const words = segment.split(/\s+/).filter(Boolean);
      for (let i = 0; i + 1 < words.length; i++) {
        const pair = [words[i]!, words[i + 1]!];
        if (pair.some((w) => generic.has(w) || /\d/.test(w))) continue;
        const phrase = foldVi(pair.join(' '));
        if (!GENERIC_PHRASES.has(phrase)) out.add(phrase);
      }
    }
  }
  return out;
}

const phraseList = (list: readonly string[]) => {
  const accented = list.map(canonical);
  // Một tiếng đơn đã bỏ dấu ("hoc", "bong", "qua") khớp quá nhiều từ khác nghĩa.
  return { accented, plain: accented.filter((p) => p.includes(' ')).map(foldVi) };
};
type PhraseList = ReturnType<typeof phraseList>;

const GIFT = phraseList(['quà', 'quà tết', 'quà tặng', 'quà biếu', 'hộp quà', 'giỏ quà', 'biếu tết']);
const ACCIDENT = phraseList([
  'nuốt nhầm', 'nuốt phải', 'uống nhầm', 'ăn nhầm', 'dính mắt', 'vào mắt', 'khí độc', 'ngộ độc', 'nhiễm độc', 'chất độc', 'độc hại', 'hóc', 'dị vật', 'nghẹn', 'ngạt', 'bỏng', 'điện giật',
  'đuối nước', 'cháy nổ', 'hỏa hoạn', 'tai nạn', 'sơ cứu', 'cấp cứu', 'nguy hiểm', 'bảo hộ', 'không trộn', 'cất giữ chất', 'cất giữ hóa chất',
]);
const SAFETY = phraseList(['an toàn']);

function mentions(texts: ReadonlyArray<string | null>, list: PhraseList): boolean {
  return texts.some((text) => {
    const clean = canonical(text ?? '');
    const padded = ` ${clean.split(/[^\p{L}\p{N}]+/u).join(' ')} `;
    return (isPlain(clean) ? list.plain : list.accented).some((p) => padded.includes(` ${p} `));
  });
}

const isGift = (a: RelatedSignals, topic: { slug: string; name: string } | null): boolean => mentions([a.title, a.focusKeyword, topic?.name ?? null, topic?.slug ?? null], GIFT);

/** "An toàn" đứng trong tiêu đề một bài quà ("quà cho bé: chọn món an toàn") không biến nó thành bài cảnh báo. */
const isAccidentOrSafety = (a: RelatedSignals): boolean => {
  const texts = [a.title, a.focusKeyword];
  return mentions(texts, ACCIDENT) || (mentions(texts, SAFETY) && !mentions(texts, GIFT));
};

const shared = (a: ReadonlySet<string>, b: Iterable<string>): number => {
  let n = 0;
  for (const x of new Set(b)) if (a.has(x)) n++;
  return Math.min(n, SIGNAL_MAX);
};

/**
 * Chọn tối đa `limit` bài liên quan nhất, điểm cao trước; bằng điểm thì giữ thứ tự của `candidates` (mới nhất trước). Không bài nào đạt `RELATED_MIN_SCORE` thì trả rỗng.
 * Dưới bài quà tặng không bao giờ có bài về tai nạn hay an toàn, dù điểm cao.
 */
export function pickRelated<T extends RelatedSignals>(article: RelatedSignals, topic: { slug: string; name: string } | null, candidates: readonly T[], limit: number): T[] {
  const gift = isGift(article, topic);
  const products = new Set(article.productIds);
  const words = phrases(article);
  return candidates
    .map((c) => ({
      c,
      score: (article.topicId !== null && c.topicId === article.topicId ? TOPIC_POINTS : 0) + shared(products, c.productIds) * PRODUCT_POINTS + shared(words, phrases(c)) * PHRASE_POINTS,
    }))
    .filter(({ c, score }) => score >= RELATED_MIN_SCORE && !(gift && isAccidentOrSafety(c)))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ c }) => c);
}
