/**
 * Phiếu đầu vào của trợ lý soạn bài Cẩm nang: người biên tập điền trước khi gọi AI. AI không mở được link, nên chỉ `note` của nguồn và `ownFacts` là căn cứ
 * để viết. Kiểu, giới hạn và luật dùng chung cho API (DTO, dịch vụ) và màn soạn.
 */
export const ARTICLE_BRIEF_TYPES = ['QUICK', 'GUIDE', 'COMPARE', 'GIFT'] as const;
export type ArticleBriefType = (typeof ARTICLE_BRIEF_TYPES)[number];

export const ARTICLE_BRIEF_TYPE_INFO: Record<ArticleBriefType, { label: string; minWords: number; maxWords: number }> = {
  QUICK: { label: 'Trả lời nhanh', minWords: 650, maxWords: 850 },
  GUIDE: { label: 'Hướng dẫn', minWords: 900, maxWords: 1400 },
  COMPARE: { label: 'So sánh', minWords: 800, maxWords: 1200 },
  GIFT: { label: 'Chọn quà', minWords: 700, maxWords: 1100 },
};

export const ARTICLE_OWN_FACT_KINDS = ['TEST', 'PHOTO', 'STAFF', 'LABEL'] as const;
export type ArticleOwnFactKind = (typeof ARTICLE_OWN_FACT_KINDS)[number];

export const ARTICLE_OWN_FACT_LABEL: Record<ArticleOwnFactKind, string> = {
  TEST: 'Kết quả tự thử',
  PHOTO: 'Ảnh tự chụp',
  STAFF: 'Câu trả lời của nhân viên',
  LABEL: 'Số liệu trên nhãn',
};

export const ARTICLE_BRIEF_QUESTION_MAX = 200;
export const ARTICLE_BRIEF_SOURCES_MIN = 2;
export const ARTICLE_BRIEF_SOURCES_MAX = 5;
export const ARTICLE_BRIEF_NOTE_MAX = 600;
export const ARTICLE_BRIEF_FACTS_MAX = 5;
export const ARTICLE_BRIEF_FACT_MAX = 600;

export interface ArticleBriefSource {
  label: string;
  url: string;
  /** Ý chính người biên tập đọc được ở nguồn. Để trống thì AI không được viện dẫn nguồn này. */
  note?: string | null;
}

export interface ArticleOwnFact {
  kind: ArticleOwnFactKind;
  detail: string;
  /** Chỉ dùng cho `PHOTO`: link https của ảnh. */
  imageUrl?: string | null;
}

export interface ArticleBrief {
  /** Câu hỏi khách hỏi thật, đúng lời khách. */
  question: string;
  type: ArticleBriefType;
  sources: ArticleBriefSource[];
  ownFacts: ArticleOwnFact[];
}

const HTTP_URL = /^https?:\/\/[^\s/\\]\S*$/i;
const HTTPS_URL = /^https:\/\/[^\s/\\]\S*$/i;

/** Hai link chỉ khác hoa thường của tên miền, phần sau `#` hay dấu `/` cuối là cùng một trang. */
const sameUrlKey = (url: string): string =>
  url
    .trim()
    .replace(/#.*$/, '')
    .replace(/\/+$/, '')
    .replace(/^https?:\/\/[^/?]+/i, (host) => host.toLowerCase().replace(/^http:/, 'https:'));

/** Các mục phiếu còn thiếu hoặc sai, mỗi mục một câu ngắn cho người biên tập. Rỗng là gọi AI được. */
export function articleBriefProblems(b: ArticleBrief): string[] {
  const out: string[] = [];
  if (b.question.trim() === '') out.push('Chưa có câu hỏi của khách');
  if (b.sources.length < ARTICLE_BRIEF_SOURCES_MIN || b.sources.length > ARTICLE_BRIEF_SOURCES_MAX) out.push(`Cần từ ${ARTICLE_BRIEF_SOURCES_MIN} nguồn, tối đa ${ARTICLE_BRIEF_SOURCES_MAX}`);
  if (b.sources.some((s) => s.label.trim() === '' || !HTTP_URL.test(s.url.trim()))) out.push('Mỗi nguồn cần tên và link http(s)');
  else if (new Set(b.sources.map((s) => sameUrlKey(s.url))).size < b.sources.length) out.push('Có nguồn bị trùng link');
  if (b.ownFacts.length === 0 || b.ownFacts.length > ARTICLE_BRIEF_FACTS_MAX || b.ownFacts.some((f) => f.detail.trim() === '')) out.push('Cần ít nhất một thông tin riêng của Tubu');
  if (b.ownFacts.some((f) => f.kind === 'PHOTO' && !HTTPS_URL.test((f.imageUrl ?? '').trim()))) out.push('Dòng ảnh tự chụp cần link https');
  return out;
}
