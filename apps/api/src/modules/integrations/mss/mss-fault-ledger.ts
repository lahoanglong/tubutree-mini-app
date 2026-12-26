import { createHash } from 'node:crypto';
import type { MssSharedStore } from './mss-circuit';
import type { MssFlag } from './mss-flag-keys';

/** Cùng cờ, cùng lý do: nhắc lại tối đa một lần mỗi chừng này. */
export const MSS_CAPABILITY_WARN_MS = 24 * 60 * 60_000;
/** Dùng được liên tục chừng này mới coi là hết lỗi, để MSS chập chờn không sinh từng cặp tin "lỗi" / "đã ổn". */
export const MSS_RECOVERY_STABLE_MS = 30 * 60_000;
/** Đợt lỗi không ai hỏi tới lâu hơn chừng này thì quên. */
const EPISODE_TTL_MS = 90 * 24 * 60 * 60_000;

const episodeKey = (flag: MssFlag) => `tubu:mss:fault:${flag}`;
const okSinceKey = (flag: MssFlag) => `tubu:mss:fault_ok_since:${flag}`;
const saidKey = (flag: MssFlag, episode: string, why: string) =>
  `tubu:mss:fault_said:${flag}:${episode}:${createHash('sha256').update(why).digest('hex').slice(0, 16)}`;
const closedKey = (flag: MssFlag, episode: string) => `tubu:mss:fault_closed:${flag}:${episode}`;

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

/**
 * Nhớ mỗi cờ MSS đang ở "đợt lỗi" nào và đã báo lý do nào. Trạng thái nằm ở Redis nên còn sau khi khởi động lại và chung cho mọi bản
 * chạy. Redis hỏng thì từng tiến trình tự nhớ: có thể thừa một tin, không bao giờ im.
 */
export class MssFaultLedger {
  private readonly local = new ProcessStore();

  constructor(
    private readonly shared: MssSharedStore | undefined,
    private readonly onSharedError: (err: unknown) => void,
  ) {}

  /** Giành quyền báo lý do này. null: đã báo trong 24 giờ. Gửi không được thì gọi hàm trả về để lần sau báo lại. */
  async claim(flag: MssFlag, why: string): Promise<(() => Promise<void>) | null> {
    if (this.shared) {
      try {
        return await this.claimIn(this.shared, flag, why);
      } catch (err) {
        this.onSharedError(err);
      }
    }
    return this.claimIn(this.local, flag, why);
  }

  /** Ghi nhận tình trạng của một lần dò. true: đợt lỗi vừa kết thúc và lần gọi này là bên duy nhất được báo "đã ổn". */
  async observe(flag: MssFlag, condition: MssFlagCondition): Promise<boolean> {
    // Đợt lỗi bắt đầu lúc Redis hỏng chỉ có trong tiến trình, nên luôn xét cả hai nơi.
    const local = await this.observeIn(this.local, flag, condition);
    if (!this.shared) return local;
    try {
      return (await this.observeIn(this.shared, flag, condition)) || local;
    } catch (err) {
      this.onSharedError(err);
      return local;
    }
  }

  private async claimIn(store: MssSharedStore, flag: MssFlag, why: string): Promise<(() => Promise<void>) | null> {
    let episode = await store.get(episodeKey(flag));
    if (episode === null) {
      const mine = String(Date.now());
      episode = (await store.setIfAbsent(episodeKey(flag), mine, EPISODE_TTL_MS)) ? mine : ((await store.get(episodeKey(flag))) ?? mine);
    }
    const key = saidKey(flag, episode, why);
    return (await store.setIfAbsent(key, '1', MSS_CAPABILITY_WARN_MS)) ? () => store.del(key) : null;
  }

  private async observeIn(store: MssSharedStore, flag: MssFlag, condition: MssFlagCondition): Promise<boolean> {
    const episode = await store.get(episodeKey(flag));
    if (episode === null) return false;
    if (condition === 'faulty') {
      await store.del(okSinceKey(flag));
      return false;
    }
    let first = false;
    if (condition === 'usable') {
      const now = Date.now();
      if (await store.setIfAbsent(okSinceKey(flag), String(now), EPISODE_TTL_MS)) return false;
      const since = Number(await store.get(okSinceKey(flag)));
      if (!(now - since >= MSS_RECOVERY_STABLE_MS)) return false;
      first = await store.setIfAbsent(closedKey(flag, episode), '1', MSS_CAPABILITY_WARN_MS);
    }
    // Đã giành được quyền báo thì xoá hỏng cũng vẫn báo; lượt dò sau dọn nốt, closedKey chặn báo lần hai.
    await Promise.all([store.del(episodeKey(flag)), store.del(okSinceKey(flag))]).catch((err: unknown) => this.onSharedError(err));
    return first;
  }
}
