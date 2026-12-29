// Lượt xin quyền Zalo đang dở (state, PKCE verifier, nơi quay lại). Ở localStorage chứ không ở sessionStorage: trên iPhone, Zalo mở trang nhận mã ở
// một tab Safari MỚI, sessionStorage của tab đã bấm không sang được nên khách gặp "Phiên không hợp lệ" và mất nơi quay lại (PROD 24/12).
// Mỗi lượt một dòng theo state để lượt bấm sau không đè lượt trước. Không nhập gì: auth-context nạp tệp này ở mọi trang.
const KEY = 'tubu_zalo_attempts';
/** Mã của Zalo sống 10 phút kể từ lúc khách bấm "Cho phép"; cộng thời gian khách đọc trang xin quyền. */
export const ZALO_ATTEMPT_TTL_MS = 30 * 60_000;
const MAX_ATTEMPTS = 4;

export interface ZaloAttempt {
  state: string;
  verifier: string;
  at: number;
  /** Trang khách đang xem trước khi đăng nhập. */
  to: string | null;
  /** Id tài khoản Email bấm "Xác minh bằng Zalo"; null là đăng nhập. */
  link: string | null;
  /** Món khách chưa đăng nhập đã chọn ở giỏ (`rememberGuestSelection`): null là cả giỏ, thiếu là lượt không mang lựa chọn. */
  picked?: string[] | null;
  /** Đi kèm `picked: null`: các món khách thấy trong giỏ lúc chọn cả giỏ (`recallSeenGuestCart`). */
  seen?: string[];
  /** Đã đem đi đổi mã: không đổi lại, chỉ còn cho biết nơi quay lại khi trang nhận mã bị tải lại. */
  used?: boolean;
  /** Đã ghi sự kiện "quay về mà chưa xong". */
  backSeen?: boolean;
  /** Zalo đã trả lời bằng lỗi: không còn là "lượt chưa về", nhưng khách lùi lại bấm Cho phép thì mã mới về cùng state này. */
  answered?: boolean;
}

function stores(): Storage[] {
  const out: Storage[] = [];
  if (typeof window === 'undefined') return out;
  for (const pick of [() => window.localStorage, () => window.sessionStorage]) {
    try {
      out.push(pick());
    } catch {
      // Trình duyệt chặn loại storage này.
    }
  }
  return out;
}

function valid(v: unknown): v is ZaloAttempt {
  const a = v as Partial<ZaloAttempt> | null;
  if (!a || typeof a.state !== 'string' || !a.state || typeof a.verifier !== 'string' || typeof a.at !== 'number') return false;
  const age = Date.now() - a.at;
  return age <= ZALO_ATTEMPT_TTL_MS && age >= -60_000;
}

function read(): ZaloAttempt[] {
  for (const s of stores()) {
    try {
      const v: unknown = JSON.parse(s.getItem(KEY) ?? 'null');
      if (Array.isArray(v)) return v.filter(valid);
    } catch {
      // Giá trị hỏng: thử storage kế tiếp.
    }
  }
  return [];
}

/** false khi không storage nào nhận: rời sang Zalo lúc này chắc chắn không đăng nhập được. */
function write(list: ZaloAttempt[]): boolean {
  for (const s of stores()) {
    try {
      if (list.length > 0) s.setItem(KEY, JSON.stringify(list.slice(-MAX_ATTEMPTS)));
      else s.removeItem(KEY);
      return true;
    } catch {
      // Đầy hoặc bị chặn: thử storage kế tiếp.
    }
  }
  return false;
}

export function saveZaloAttempt(a: Pick<ZaloAttempt, 'state' | 'verifier' | 'to' | 'link' | 'picked' | 'seen'>): boolean {
  return write([...read().filter((x) => x.state !== a.state), { ...a, at: Date.now() }]);
}

export function findZaloAttempt(state: string | null): ZaloAttempt | null {
  return (state && read().find((a) => a.state === state)) || null;
}

/** Lấy lượt khớp state để đổi mã, đúng một lần. null: state lạ, quá hạn hoặc đã dùng. */
export function takeZaloAttempt(state: string | null): ZaloAttempt | null {
  const hit = findZaloAttempt(state);
  if (!hit || hit.used) return null;
  write(read().map((a) => (a.state === hit.state ? { ...a, used: true, verifier: '' } : a)));
  return hit;
}

/** Trả lại lượt vừa lấy bằng `takeZaloAttempt` khi yêu cầu đổi mã không có ai nhận. */
export function returnZaloAttempt(attempt: ZaloAttempt): void {
  write(read().map((a) => (a.state === attempt.state ? attempt : a)));
}

/** Lượt đăng nhập mới nhất đã sang Zalo mà chưa quay về trang nhận mã. */
export function pendingZaloLogin(): ZaloAttempt | null {
  return read().filter((a) => !a.used && !a.answered && a.link === null).pop() ?? null;
}

/** true đúng một lần cho mỗi lượt, để sự kiện "quay về mà chưa xong" không bị đếm lặp khi khách tải lại trang. */
export function markZaloBackSeen(state: string): boolean {
  const hit = findZaloAttempt(state);
  if (!hit || hit.backSeen) return false;
  return write(read().map((a) => (a.state === state ? { ...a, backSeen: true } : a)));
}

/** Đăng nhập xong thì dọn mọi lượt dở. `keep`: Zalo trả lời bằng lỗi, lượt vẫn đổi mã được cho tới khi hết hạn. */
export function settleZaloAttempts({ keep = false }: { keep?: boolean } = {}): void {
  write(keep ? read().map((a) => ({ ...a, answered: true })) : read().filter((a) => a.used));
}
