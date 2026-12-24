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
 * Dấu câu, từ chung chung và số ngắt cụm: mỗi chuỗi con là các cụm chồng nhau của một đoạn liền.
 */
function phraseRuns(a: RelatedSignals): string[][] {
  const runs: string[][] = [];
  for (const text of [a.title, a.focusKeyword ?? '']) {
    const clean = canonical(text);
    const generic = isPlain(clean) ? GENERIC_WORDS.plain : GENERIC_WORDS.accented;
    for (const segment of clean.split(/[^\p{L}\p{N}\s]+/u)) {
      const words = segment.split(/\s+/).filter(Boolean);
      let run: string[] = [];
      for (let i = 0; i + 1 < words.length; i++) {
        const pair = [words[i]!, words[i + 1]!];
        const phrase = foldVi(pair.join(' '));
        if (!pair.some((w) => generic.has(w) || /\d/.test(w)) && !GENERIC_PHRASES.has(phrase)) {
          run.push(phrase);
          continue;
        }
        if (run.length > 0) runs.push(run);
        run = [];
      }
      if (run.length > 0) runs.push(run);
    }
  }
  return runs;
}

/** Số cụm từ chung. Các cụm chồng nhau liền kề ("tet nguyen", "nguyen dan") là một cụm dài, tính một lần. */
function sharedPhrases(runs: readonly string[][], other: ReadonlySet<string>): number {
  const seen = new Set<string>();
  let n = 0;
  for (const run of runs) {
    let inMatch = false;
    for (const phrase of run) {
      const hit = other.has(phrase);
      if (hit && !inMatch && !seen.has(phrase)) n++;
      if (hit) seen.add(phrase);
      inMatch = hit;
    }
  }
  return Math.min(n, SIGNAL_MAX);
}

const phraseList = (list: readonly string[]) => {
  const accented = list.map(canonical);
  // Một tiếng đơn đã bỏ dấu ("hoc", "bong", "qua") khớp quá nhiều từ khác nghĩa.
  return { accented, plain: accented.filter((p) => p.includes(' ')).map(foldVi) };
};
type PhraseList = ReturnType<typeof phraseList>;

/** Cụm nhiều tiếng chỉ có ích cho chữ gõ không dấu, vì "quà", "tặng", "biếu" đứng riêng đã đủ khi có dấu. */
const GIFT = phraseList([
  'quà', 'tặng', 'biếu', 'giỏ tết', 'hộp tết', 'set tết',
  'quà tết', 'quà tặng', 'quà biếu', 'quà cho', 'quà sinh nhật', 'quà tân gia', 'quà cưới', 'quà noel', 'quà giáng sinh', 'hộp quà', 'giỏ quà', 'set quà', 'món quà', 'gói quà', 'tặng quà', 'tặng gì', 'tặng mẹ', 'tặng bố', 'tặng bạn', 'biếu tết', 'biếu gì', 'biếu bố', 'biếu mẹ', 'biếu ông',
]);
/** Tai nạn, cảnh báo và hoá chất tẩy rửa. Chỉ dùng để chặn dưới bài quà tặng nên thà chặn dư: bài quà mất một gợi ý, không mất gì khác. */
const WARNING = phraseList([
  'an toàn', 'tai nạn', 'sơ cứu', 'cấp cứu', 'nguy hiểm', 'nguy cơ', 'rủi ro', 'cảnh báo', 'khuyến cáo', 'phòng tránh', 'tử vong', 'có hại', 'gây hại', 'độc hại',
  'nuốt', 'nuốt nhầm', 'nuốt phải', 'uống nhầm', 'uống phải', 'ăn nhầm', 'ăn phải', 'hít phải', 'dính mắt', 'vào mắt', 'hóc', 'dị vật', 'nghẹn', 'ngạt', 'sặc', 'đuối nước',
  'khí độc', 'ngộ độc', 'nhiễm độc', 'trúng độc', 'chất độc', 'dị ứng', 'kích ứng', 'ngứa',
  'bỏng', 'phỏng', 'điện giật', 'giật điện', 'co giật', 'cháy', 'cháy nổ', 'hoả hoạn', 'rò rỉ', 'té ngã', 'ngã', 'chảy máu', 'xa tầm tay', 'tầm tay trẻ',
  'bảo hộ', 'thông gió', 'hoá chất', 'tẩy rửa', 'thuốc tẩy', 'không trộn', 'cất giữ chất',
]);

function mentions(texts: ReadonlyArray<string | null>, list: PhraseList): boolean {
  return texts.some((text) => {
    const clean = canonical(text ?? '');
    const padded = ` ${clean.split(/[^\p{L}\p{N}]+/u).join(' ')} `;
    return (isPlain(clean) ? list.plain : list.accented).some((p) => padded.includes(` ${p} `));
  });
}

const textsOf = (a: RelatedSignals) => [a.title, a.focusKeyword];

/**
 * Chọn tối đa `limit` bài liên quan nhất, điểm cao trước; bằng điểm thì giữ thứ tự của `candidates` (mới nhất trước). Không bài nào đạt `RELATED_MIN_SCORE` thì trả rỗng.
 *
 * Dưới bài quà tặng có thêm hai lớp, vì bài tai nạn và an toàn không được hiện ở đó: (1) chỉ nhận bài cùng chủ đề quà, bài quà khác, hoặc bài chung sản phẩm;
 * (2) bỏ mọi bài có chữ cảnh báo. Lớp (1) giữ được cả khi bài cảnh báo dùng chữ không có trong danh sách.
 */
export function pickRelated<T extends RelatedSignals>(article: RelatedSignals, topic: { slug: string; name: string } | null, candidates: readonly T[], limit: number): T[] {
  const giftTopic = topic !== null && mentions([topic.name, topic.slug], GIFT);
  const gift = giftTopic || mentions(textsOf(article), GIFT);
  const products = new Set(article.productIds);
  const runs = phraseRuns(article);
  return candidates
    .map((c) => {
      const sameTopic = article.topicId !== null && c.topicId === article.topicId;
      const items = Math.min([...new Set(c.productIds)].filter((id) => products.has(id)).length, SIGNAL_MAX);
      const score = (sameTopic ? TOPIC_POINTS : 0) + items * PRODUCT_POINTS + sharedPhrases(runs, new Set(phraseRuns(c).flat())) * PHRASE_POINTS;
      return { c, sameTopic, items, score };
    })
    .filter(({ c, sameTopic, items, score }) => {
      if (score < RELATED_MIN_SCORE) return false;
      if (!gift) return true;
      return ((giftTopic && sameTopic) || items > 0 || mentions(textsOf(c), GIFT)) && !mentions(textsOf(c), WARNING);
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ c }) => c);
}
