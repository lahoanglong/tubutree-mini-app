/** Thao tác tiêu điểm hoặc giọt nước mà máy chủ nhận Idempotency-Key và khách bấm thẳng một nút (không có hộp xác nhận giữ khoá). */
export type HeldAction = 'spin' | 'streak-freeze';

/** Hạn giữ khoá chưa rõ kết quả, tính từ lần bấm đầu: giữ mãi thì lần bấm hôm sau nhận lại kết quả cũ (máy chủ nhớ khoá 30 ngày). */
export const HELD_KEY_MS = 15 * 60 * 1000;

interface HeldKey {
  key: string;
  at: number;
}

function parse(raw: string | null): HeldKey | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<HeldKey> | null;
    return typeof v?.key === 'string' && v.key && typeof v.at === 'number' ? { key: v.key, at: v.at } : null;
  } catch {
    return null;
  }
}

/**
 * Một ý định = một Idempotency-Key. Khoá được lưu TRƯỚC khi gửi và sống qua tải lại trang: mất mạng, quá hạn, 401, 429, 5xx thì lần
 * trước có thể đã trừ rồi nên bấm lại phải gửi đúng khoá cũ. Có kết quả hoặc máy chủ từ chối hẳn thì bỏ khoá, lần sau là ý định mới.
 */
export function createHeldKeys({
  storage,
  newKey,
  isRejected,
}: {
  /** sessionStorage của trang; được phép ném (trình duyệt chặn), khi đó khoá chỉ sống trong bộ nhớ trang. */
  storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  newKey: () => string;
  /** Máy chủ đã trả lời là không làm (400/404/409/422), khác với lỗi chưa rõ kết quả. */
  isRejected: (error: unknown) => boolean;
}) {
  // Chỉ có giá trị khi ghi sessionStorage hỏng.
  const memory = new Map<HeldAction, HeldKey>();
  const nameOf = (action: HeldAction) => `tubu_held_key:${action}`;

  const read = (action: HeldAction): HeldKey | null => {
    const inMemory = memory.get(action);
    if (inMemory) return inMemory;
    try {
      return parse(storage().getItem(nameOf(action)));
    } catch {
      return null;
    }
  };
  const keyFor = (action: HeldAction): string => {
    const held = read(action);
    if (held && Date.now() - held.at <= HELD_KEY_MS) return held.key;
    const next = { key: newKey(), at: Date.now() };
    try {
      storage().setItem(nameOf(action), JSON.stringify(next));
      memory.delete(action);
    } catch {
      memory.set(action, next);
    }
    return next.key;
  };
  // Chỉ bỏ đúng khoá của lượt vừa xong: lượt cũ về muộn không được xoá khoá của lượt mới đang chờ.
  const release = (action: HeldAction, key: string) => {
    if (read(action)?.key !== key) return;
    memory.delete(action);
    try {
      storage().removeItem(nameOf(action));
    } catch {
      /* không ghi được thì cũng không có gì để xoá */
    }
  };

  return {
    async run<T>(action: HeldAction, send: (key: string) => Promise<T>): Promise<T> {
      const key = keyFor(action);
      try {
        const result = await send(key);
        release(action, key);
        return result;
      } catch (e) {
        if (isRejected(e)) release(action, key);
        throw e;
      }
    },
  };
}
