// Việc khách vừa bấm lúc chưa đăng nhập: trang đăng nhập đọc để nói vì sao khách ở đó, nơi khách quay về đọc để làm nốt.
// sessionStorage như `rememberPendingAdd`: đường đi qua Zalo hay Google là chuyển cả trang.
export const LOGIN_INTENT_KEY = 'tubu_login_intent';
export const LOGIN_INTENT_TTL_MS = 10 * 60_000;

/** `restock` chỉ để nói lý do: việc đăng ký do `pending-restock.ts` lo, vì còn phải chọn lại phân loại và chờ trạng thái. */
const KINDS = ['wishlist', 'group', 'join', 'restock', 'ask'] as const;
export type LoginIntentKind = (typeof KINDS)[number];

export interface LoginIntent {
  kind: LoginIntentKind;
  /** Mã sản phẩm, riêng `join` là mã nhóm, `restock` là mã phân loại và `ask` là câu gợi ý của Trợ lý AI. */
  id: string;
  /** Nơi quay lại sau đăng nhập, đúng chuỗi đưa vào `loginHref`. */
  path: string;
}
/** `seen`: trang đăng nhập đã mở với việc này, nên thấy khách ở trang khác mà vẫn chưa đăng nhập nghĩa là đã bỏ dở. */
type Stored = LoginIntent & { at: number; seen?: boolean };

function store(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function clear(): void {
  try {
    store()?.removeItem(LOGIN_INTENT_KEY);
  } catch {
    /* không có storage thì không có gì để xoá */
  }
}

function write(v: Stored): void {
  try {
    store()?.setItem(LOGIN_INTENT_KEY, JSON.stringify(v));
  } catch {
    /* không có storage thì khách tự bấm lại sau khi đăng nhập */
  }
}

/** Đọc mà không xoá; quá hạn, hỏng hay sai dạng thì xoá và trả null. */
function read(now: number): Stored | null {
  try {
    const raw = store()?.getItem(LOGIN_INTENT_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Stored> | null;
    if (
      v &&
      KINDS.includes(v.kind as LoginIntentKind) &&
      typeof v.id === 'string' &&
      typeof v.path === 'string' &&
      typeof v.at === 'number' &&
      now - v.at <= LOGIN_INTENT_TTL_MS
    )
      return v as Stored;
  } catch {
    /* hỏng: xoá ở dưới */
  }
  clear();
  return null;
}

const plain = ({ kind, id, path }: Stored): LoginIntent => ({ kind, id, path });

export function rememberLoginIntent(intent: LoginIntent, now: number = Date.now()): void {
  write({ kind: intent.kind, id: intent.id, path: intent.path, at: now });
}

/** Lấy rồi xoá, dùng đúng một lần. Khác loại, hoặc khác `path` khi có truyền, thì để nguyên và trả null. */
export function takeLoginIntent(kind: LoginIntentKind, path?: string, now: number = Date.now()): LoginIntent | null {
  const v = read(now);
  if (!v || v.kind !== kind || (path !== undefined && v.path !== path)) return null;
  clear();
  return plain(v);
}

/** Trang đăng nhập gọi khi mở: việc của đúng nơi quay lại thì đánh dấu đã tới và trả về; không khớp là sót từ lần trước nên xoá. */
export function openLoginIntent(returnTo: string | null, now: number = Date.now()): LoginIntent | null {
  const v = read(now);
  if (!v) return null;
  if (v.path !== returnTo) {
    clear();
    return null;
  }
  write({ ...v, seen: true });
  return plain(v);
}

/** Đã đăng nhập mà ở trang khác nơi đã bấm: bỏ việc đó, kẻo vài phút sau khách mở lại trang cũ để xem thì web tự làm. */
export function dropLoginIntentElsewhere(pathname: string, now: number = Date.now()): void {
  const v = read(now);
  if (v && v.path.split('?')[0] !== pathname) clear();
}

/** Khách rời trang đăng nhập mà chưa đăng nhập: quên việc đó, để lần đăng nhập sau không tự làm điều khách đã bỏ. */
export function dropSeenLoginIntent(now: number = Date.now()): void {
  if (read(now)?.seen) clear();
}
