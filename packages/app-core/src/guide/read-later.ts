/**
 * "Lưu đọc sau" của Cẩm nang: danh sách bài khách đánh dấu, giữ ở máy khách (không migration, không tài khoản).
 * Kho khoá-giá trị kiểu `localStorage` do app truyền vào (app-core không chạm `window`). Kho không đọc/ghi được (WebView chặn, chế độ riêng tư):
 * danh sách vẫn đúng trong phiên nhờ bộ nhớ dự phòng.
 */
export interface ReadLaterStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ReadLaterEntry {
  slug: string;
  title: string;
  /** Mốc lưu (ms), bài lưu sau cùng nằm đầu danh sách. */
  savedAt: number;
}

export const READ_LATER_STORAGE_KEY = 'tubu.guide.read-later';
export const READ_LATER_MAX = 30;
const TITLE_MAX = 160;

let memory: ReadLaterEntry[] | null = null;

const isEntry = (v: unknown): v is ReadLaterEntry =>
  !!v && typeof v === 'object' && typeof (v as ReadLaterEntry).slug === 'string' && (v as ReadLaterEntry).slug !== '' && typeof (v as ReadLaterEntry).title === 'string' && typeof (v as ReadLaterEntry).savedAt === 'number' && Number.isFinite((v as ReadLaterEntry).savedAt);

/** Danh sách đã lưu, mới nhất trước. Dữ liệu hỏng đọc như rỗng, dòng lạ bị bỏ, slug trùng giữ dòng mới nhất. */
export function readLaterList(store: ReadLaterStore | null | undefined): ReadLaterEntry[] {
  if (memory) return memory;
  if (!store) return [];
  try {
    const raw = store.getItem(READ_LATER_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed)) return [];
    const bySlug = new Map<string, ReadLaterEntry>();
    for (const e of parsed) if (isEntry(e) && (bySlug.get(e.slug)?.savedAt ?? -1) < e.savedAt) bySlug.set(e.slug, { slug: e.slug, title: e.title.slice(0, TITLE_MAX), savedAt: e.savedAt });
    return [...bySlug.values()].sort((a, b) => b.savedAt - a.savedAt).slice(0, READ_LATER_MAX);
  } catch {
    return [];
  }
}

export const isReadLater = (slug: string, store: ReadLaterStore | null | undefined): boolean => readLaterList(store).some((e) => e.slug === slug);

function write(list: ReadLaterEntry[], store: ReadLaterStore | null | undefined): ReadLaterEntry[] {
  memory = list;
  try {
    store?.setItem(READ_LATER_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Đã nhớ trong phiên ở trên.
  }
  return list;
}

/** Lưu bài nếu chưa có, bỏ nếu đã có. Trả danh sách mới. Đầy `READ_LATER_MAX` thì bài cũ nhất rời đi. */
export function toggleReadLater(entry: { slug: string; title: string }, now: number, store: ReadLaterStore | null | undefined): ReadLaterEntry[] {
  const list = readLaterList(store);
  if (list.some((e) => e.slug === entry.slug)) return write(list.filter((e) => e.slug !== entry.slug), store);
  return write([{ slug: entry.slug, title: entry.title.slice(0, TITLE_MAX), savedAt: now }, ...list].slice(0, READ_LATER_MAX), store);
}

/** Chỉ spec dùng: xoá bộ nhớ dự phòng giữa các ca. */
export function resetReadLaterMemoryForTest(): void {
  memory = null;
}
