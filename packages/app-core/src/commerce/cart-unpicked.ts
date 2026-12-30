/**
 * Món khách đã bỏ chọn ở giỏ, nhớ trên máy để mở lại giỏ không tự chọn lại. Khoá là đúng dòng giỏ (tài khoản: id dòng; giỏ khách:
 * `guestToken`) kèm số lượng lúc bỏ chọn: xoá rồi thêm lại ra dòng mới, thêm nữa thì số tăng, cả hai đều được chọn lại mà không
 * phải móc vào từng lối thêm giỏ.
 */
const KEY = 'tubu_cart_unpicked';
const MAX_ENTRIES = 200;

export type Unpicked = Readonly<Record<string, number>>;

const NONE: Unpicked = Object.freeze({});
const listeners = new Set<() => void>();
let cache: { raw: string; value: Unpicked } | null = null;

export const guestToken = (l: { variationId: string; addedAt: number }): string => `${l.variationId}@${l.addedAt}`;

/** Máy không ghi được (đầy, chặn lưu) thì giữ trong lượt mở này, để khách vẫn bỏ chọn được. */
let unsaved: Unpicked | null = null;

export function readUnpicked(): Unpicked {
  if (unsaved) return unsaved;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return NONE;
    if (cache?.raw !== raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      cache = { raw, value: Object.fromEntries(Object.entries(parsed).filter((e): e is [string, number] => typeof e[1] === 'number')) };
    }
    return cache.value;
  } catch {
    return NONE;
  }
}

function write(value: Record<string, number>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(value).slice(-MAX_ENTRIES))));
    unsaved = null;
  } catch {
    unsaved = value;
  }
  listeners.forEach((l) => l());
}

export function subscribeUnpicked(onChange: () => void): () => void {
  listeners.add(onChange);
  const onStorage = (e: { key: string | null }) => {
    if (e.key === KEY || e.key === null) onChange();
  };
  const target = globalThis as unknown as {
    addEventListener?: (type: string, fn: typeof onStorage) => void;
    removeEventListener?: (type: string, fn: typeof onStorage) => void;
  };
  target.addEventListener?.('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    target.removeEventListener?.('storage', onStorage);
  };
}

export const isUnpicked = (map: Unpicked, token: string, quantity: number): boolean => {
  const at = map[token];
  return at !== undefined && quantity <= at;
};

/** `quantity` là số lượng lúc bỏ chọn; `null` là chọn lại. Đọc rồi ghi từng món để hai tab không đè nhau. */
export function markUnpicked(token: string, quantity: number | null): void {
  const next = { ...readUnpicked() };
  if (quantity === null) {
    if (next[token] === undefined) return;
    delete next[token];
  } else next[token] = quantity;
  write(next);
}

/** Dòng đang thấy đã nhiều hơn lúc bỏ chọn thì quên hẳn, để giảm số lại không bỏ chọn lần nữa. */
export function pruneUnpicked(lines: readonly { token: string; quantity: number }[]): void {
  const map = readUnpicked();
  const stale = lines.filter((l) => map[l.token] !== undefined && l.quantity > map[l.token]!);
  if (stale.length === 0) return;
  const next = { ...map };
  for (const l of stale) delete next[l.token];
  write(next);
}

/** Các dòng được tính tiền theo những gì đã nhớ; `undefined` = cả giỏ. */
export function pickedIds(lines: readonly { id: string; quantity: number }[], map: Unpicked): string[] | undefined {
  const ids = lines.filter((l) => !isUnpicked(map, l.id, l.quantity)).map((l) => l.id);
  return ids.length === lines.length ? undefined : ids;
}
