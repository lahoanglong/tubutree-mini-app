/**
 * Một lượt quay từ lúc bấm tới lúc dừng, dùng chung cho web và Mini App: vòng chạy ngay khi bấm, chờ máy chủ, chậm dần về múi trúng; máy chủ
 * chậm hay lỗi thì dừng và báo. Máy chủ chống trừ hai lần bằng khoá lượt quay, nên nơi gọi giữ nguyên khoá cho tới khi có kết quả.
 */
import { errorStatus } from '../api/error-status';
import { WHEEL_SPIN_MS, wheelStopAngle } from './event-wheel';
import { animateSpin, prefersReducedMotion, WHEEL_STILL_MS, wheelSlot } from './wheel-fx';

/** Chờ máy chủ tối đa chừng này rồi báo khách, dù lệnh gọi vẫn có thể đang chạy. */
export const SPIN_WAIT_MS = 8000;

/** Tốc độ lúc chờ (độ mỗi ms), bằng tốc độ đầu của đoạn chậm dần nên lúc có kết quả vòng không khựng. */
const WAIT_SPEED = 1.4;
const WAIT_RAMP_MS = 250;

export class SpinSlowError extends Error {}

type Raf = { requestAnimationFrame?: (cb: (now: number) => void) => number; cancelAnimationFrame?: (id: number) => void };

/** Quay đều từ `from` cho tới khi gọi hàm trả về; hàm đó dừng vòng và trả góc đang đứng. */
function idle(o: { from: number; n: number; frame: (deg: number) => void; tick: (t: number) => void }): () => number {
  const { requestAnimationFrame: rq, cancelAnimationFrame: cancel } = globalThis as unknown as Raf;
  let deg = o.from;
  if (!rq) return () => deg;
  const start = performance.now();
  let slot = wheelSlot(deg, o.n);
  let id = 0;
  const step = (now: number) => {
    const t = Math.max(0, now - start);
    deg = o.from + WAIT_SPEED * (t < WAIT_RAMP_MS ? t ** 2 / (2 * WAIT_RAMP_MS) : t - WAIT_RAMP_MS / 2);
    o.frame(deg);
    const s = wheelSlot(deg, o.n);
    if (s !== slot) o.tick(0);
    slot = s;
    id = rq(step);
  };
  id = rq(step);
  return () => {
    cancel?.(id);
    return deg;
  };
}

/** Trả hàm dừng hẳn (rời trang): sau đó không vẽ, không gọi `land` hay `fail`. */
export function runSpin<O extends { result: { prizeId: string | null } }>(o: {
  from: number;
  prizes: readonly { id: string }[];
  ask: () => Promise<O>;
  frame: (deg: number) => void;
  tick: (t: number) => void;
  land: (deg: number, out: O) => void;
  fail: (e: unknown, deg: number) => void;
}): () => void {
  const n = o.prizes.length;
  const still = prefersReducedMotion();
  const halt = still ? () => o.from : idle({ from: o.from, n, frame: o.frame, tick: o.tick });
  let waiting = true;
  let stopLanding: () => void = () => undefined;
  let timer = setTimeout(() => failed(new SpinSlowError()), SPIN_WAIT_MS);
  const settle = () => {
    waiting = false;
    clearTimeout(timer);
    return halt();
  };
  const failed = (e: unknown) => {
    if (waiting) o.fail(e, settle());
  };
  o.ask().then((out) => {
    if (!waiting) return;
    const from = settle();
    const i = o.prizes.findIndex((p) => p.id === out.result.prizeId);
    const to = i >= 0 ? wheelStopAngle(from, i, n) : from;
    if (!still) stopLanding = animateSpin({ from, to, n, ms: WHEEL_SPIN_MS, start: performance.now(), moving: true, frame: o.frame, tick: o.tick });
    timer = setTimeout(() => o.land(to, out), still ? WHEEL_STILL_MS : WHEEL_SPIN_MS);
  }, failed);
  return () => {
    settle();
    stopLanding();
  };
}

/** Câu báo khi lượt quay hỏng. Máy chủ từ chối hẳn (4xx) thì chỉ nói lý do; còn lại mời thử lại và nói rõ không mất lượt. */
export function spinFailure(e: unknown, textOf: (e: unknown) => string): { text: string; retry: boolean } {
  if (e instanceof SpinSlowError) return { text: 'Mạng chậm nên chưa có kết quả. Bạn bấm Thử lại, lượt này không bị trừ hai lần.', retry: true };
  const status = errorStatus(e) ?? 0;
  const refused = status >= 400 && status < 500 && status !== 408 && status !== 429;
  const text = textOf(e).trim();
  return refused ? { text, retry: false } : { text: `${/[.!?…]$/.test(text) ? text : `${text}.`} Lượt này không bị trừ hai lần.`, retry: true };
}
