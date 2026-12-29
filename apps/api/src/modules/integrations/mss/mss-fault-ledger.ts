import { createHash } from 'node:crypto';
import type { MssSharedStore } from './mss-circuit';
import type { MssFlag } from './mss-flag-keys';

/** Cùng cờ, cùng lý do: nhắc lại tối đa một lần mỗi chừng này. Mỗi cờ cũng chỉ báo "đã ổn" tối đa một lần mỗi chừng này. */
export const MSS_CAPABILITY_WARN_MS = 24 * 60 * 60_000;
/** Dùng được liên tục chừng này mới coi là hết lỗi. */
export const MSS_RECOVERY_STABLE_MS = 30 * 60_000;
/**
 * Quyền báo giành được chỉ giữ chừng này cho tới khi tin tới được ít nhất một admin: gửi hỏng hay tiến trình chết giữa chừng thì hết hạn
 * là bên khác báo lại. Ngắn hơn một chu kỳ dò 5 phút để lượt dò kế tiếp thử lại được.
 */
const LEASE_MS = 4 * 60_000;
/** Hạn dọn khoá, tính từ lúc bắt đầu đợt lỗi. Lỗi kéo dài hơn thì thành đợt mới và có thể thừa một tin. */
const EPISODE_TTL_MS = 90 * 24 * 60 * 60_000;

const REPORT_KEY = 'tubu:mss:fault_report';
const episodeKey = (flag: MssFlag) => `tubu:mss:fault:${flag}`;
const okSinceKey = (flag: MssFlag) => `tubu:mss:fault_ok_since:${flag}`;
const recoveredKey = (flag: MssFlag) => `tubu:mss:fault_recovered:${flag}`;
const saidKey = (flag: MssFlag, episode: string, why: string) =>
  `tubu:mss:fault_said:${flag}:${episode}:${createHash('sha256').update(why).digest('hex').slice(0, 16)}`;

class ProcessStore implements MssSharedStore {
  private readonly data = new Map<string, { value: string; until: number }>();

  async get(key: string): Promise<string | null> {
    const e = this.data.get(key);
    if (!e) return null;
    if (e.until > Date.now()) return e.value;
    this.data.delete(key);
    return null;
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    const now = Date.now();
    for (const [k, e] of this.data) if (e.until <= now) this.data.delete(k);
    this.data.set(key, { value, until: now + ttlMs });
  }

  async setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean> {
    const e = this.data.get(key);
    if (e && e.until > Date.now()) return false;
    await this.set(key, value, ttlMs);
    return true;
  }

  async del(key: string): Promise<void> {
    this.data.delete(key);
  }
}

/** `usable`: cờ dùng được ở lần dò vừa xong. `faulty`: còn lỗi. `off`: admin đã tắt cờ, không còn gì để theo dõi. */
export type MssFlagCondition = 'usable' | 'faulty' | 'off';

/** Gọi khi tin đã tới ít nhất một admin. Không ném. Không gọi thì quyền báo tự hết hạn và tin được thử lại. */
export type MssNoticeDelivered = () => Promise<void>;

/**
 * Nhớ mỗi cờ MSS đang ở "đợt lỗi" nào và đã báo lý do nào. Trạng thái nằm ở Redis nên còn sau khi khởi động lại và chung cho mọi bản
 * chạy. Redis hỏng thì từng tiến trình tự nhớ theo cùng nhịp nên có thể thừa tin.
 *
 * MSS chập chờn: mỗi cờ chỉ đóng đợt lỗi một lần mỗi 24 giờ. Trong ngày đã báo ổn rồi mà lỗi lại thì mở đợt mới và báo ngay, nhưng đợt đó
 * để mở tới hết 24 giờ, nên không sinh từng cặp tin "lỗi" / "đã ổn" theo nhịp chập chờn, và lỗi lại sau tin "đã ổn" luôn được báo.
 * Ngoại lệ: Redis chớp tắt trong lúc MSS cũng lỗi. Đợt nhớ trong tiến trình có thể báo ổn khi đợt ở Redis còn mở, rồi lần lỗi sau cùng
 * lý do phải chờ hết 24 giờ của tin trước. Thẻ Kết nối MSS vẫn đúng vì đọc thẳng kết quả dò.
 */
export class MssFaultLedger {
  private readonly local = new ProcessStore();

  /**
   * Một lượt dò hỏi mọi cờ cùng lúc: Redis khựng một nhịp là đủ số lần quá hạn để mở cầu dao chung 30 giây, làm hỏng cả mã đăng nhập
   * và đẩy đơn. `claim` nằm trên đường request nên vẫn theo cầu dao để lỗi ngay khi Redis sập.
   */
  private readonly polled: MssSharedStore | undefined;

  constructor(
    private readonly shared: MssSharedStore | undefined,
    private readonly onSharedError: (err: unknown) => void,
  ) {
    this.polled = shared?.background?.() ?? shared;
  }

  /**
   * Một lúc chỉ một bên gom tin lỗi: hai bên cùng gom sẽ chia nhau các cờ thành nhiều tin. null: bên khác đang gom.
   * `shared: false`: Redis vừa lỗi, lượt này chỉ dùng bộ nhớ để không dồn thêm lệnh quá hạn vào cầu dao chung.
   */
  async lockReport(): Promise<{ shared: boolean; release: () => Promise<void> } | null> {
    const lockIn = async (store: MssSharedStore, shared: boolean) =>
      (await store.setIfAbsent(REPORT_KEY, '1', LEASE_MS))
        ? { shared, release: () => store.del(REPORT_KEY).catch((err: unknown) => this.onSharedError(err)) }
        : null;
    if (this.shared) {
      try {
        return await lockIn(this.shared, true);
      } catch (err) {
        this.onSharedError(err);
      }
    }
    return lockIn(this.local, false);
  }

  /** Giành quyền báo lý do này. null: đã báo trong 24 giờ, hoặc bên khác đang gửi. */
  async claim(flag: MssFlag, why: string, lock?: { shared: boolean }): Promise<MssNoticeDelivered | null> {
    if (this.shared && lock?.shared !== false) {
      try {
        return await this.claimIn(this.shared, flag, why);
      } catch (err) {
        if (lock) lock.shared = false;
        this.onSharedError(err);
      }
    }
    return this.claimIn(this.local, flag, why);
  }

  /** Ghi nhận tình trạng của một lần dò. Khác null: đợt lỗi đã hết và lần gọi này là bên duy nhất được báo "đã ổn". */
  async observe(flag: MssFlag, condition: MssFlagCondition, now: number): Promise<MssNoticeDelivered | null> {
    // Đợt lỗi bắt đầu lúc Redis hỏng chỉ có trong tiến trình, nên luôn xét cả hai nơi.
    const local = await this.observeIn(this.local, flag, condition, now);
    let shared: MssNoticeDelivered | null = null;
    if (this.polled) {
      try {
        shared = await this.observeIn(this.polled, flag, condition, now);
      } catch (err) {
        this.onSharedError(err);
      }
    }
    if (!local || !shared) return local ?? shared;
    return async () => {
      await local();
      await shared();
    };
  }

  private async claimIn(store: MssSharedStore, flag: MssFlag, why: string): Promise<MssNoticeDelivered | null> {
    let episode = await store.get(episodeKey(flag));
    if (episode === null) {
      const mine = String(Date.now());
      episode = (await store.setIfAbsent(episodeKey(flag), mine, EPISODE_TTL_MS)) ? mine : ((await store.get(episodeKey(flag))) ?? mine);
    }
    const key = saidKey(flag, episode, why);
    if (!(await store.setIfAbsent(key, '1', LEASE_MS))) return null;
    return this.settled(() => store.set(key, '1', MSS_CAPABILITY_WARN_MS));
  }

  private async observeIn(store: MssSharedStore, flag: MssFlag, condition: MssFlagCondition, now: number): Promise<MssNoticeDelivered | null> {
    if ((await store.get(episodeKey(flag))) === null) return null;
    if (condition === 'faulty') {
      await store.del(okSinceKey(flag));
      return null;
    }
    // Xoá đợt trước rồi mới khoá tin "đã ổn": hỏng giữa chừng thì thừa một tin, không để đợt cũ nuốt lần lỗi sau.
    const close = async () => {
      await store.del(episodeKey(flag));
      await store.del(okSinceKey(flag));
    };
    if (condition === 'off') {
      await close();
      return null;
    }
    if (await store.setIfAbsent(okSinceKey(flag), String(now), EPISODE_TTL_MS)) return null;
    const since = Number(await store.get(okSinceKey(flag)));
    if (!(now - since >= MSS_RECOVERY_STABLE_MS)) return null;
    if (!(await store.setIfAbsent(recoveredKey(flag), '1', LEASE_MS))) return null;
    return this.settled(async () => {
      await close();
      await store.set(recoveredKey(flag), '1', MSS_CAPABILITY_WARN_MS);
    });
  }

  private settled(write: () => Promise<void>): MssNoticeDelivered {
    return () => write().catch((err: unknown) => this.onSharedError(err));
  }
}
