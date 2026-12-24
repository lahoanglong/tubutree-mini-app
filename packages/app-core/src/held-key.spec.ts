import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHeldKeys, HELD_KEY_MS } from './held-key';

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string): void => void data.set(k, v),
    removeItem: (k: string): void => void data.delete(k),
  };
}
type FakeStorage = Omit<ReturnType<typeof fakeStorage>, 'data'>;

class Rejected extends Error {}
let seq = 0;
/** Mỗi lần gọi là một lần mở trang: bộ nhớ mới, sessionStorage còn nguyên. */
const openPage = (storage: () => FakeStorage) =>
  createHeldKeys({ storage, newKey: () => `key-${String(++seq).padStart(8, '0')}`, isRejected: (e) => e instanceof Rejected });

const lost = async (): Promise<string> => {
  throw new Error('mất phản hồi');
};
const echo = async (key: string) => key;

afterEach(() => {
  vi.useRealTimers();
});

describe('createHeldKeys: một khoá cho mỗi ý định, sống qua tải lại trang', () => {
  it('khoá đã lưu TRƯỚC khi gửi: tải lại giữa lúc chờ vẫn gửi đúng khoá cũ', async () => {
    const s = fakeStorage();
    let sent = '';
    void openPage(() => s).run('spin', (key) => {
      sent = key;
      return new Promise(() => undefined);
    });
    expect(sent).toBeTruthy();
    expect(await openPage(() => s).run('spin', echo)).toBe(sent);
  });

  it('mất phản hồi, bấm lại, tải lại rồi bấm lại: cùng khoá; có kết quả rồi thì lần mua kế là khoá mới', async () => {
    const s = fakeStorage();
    const seen: string[] = [];
    const fail = (key: string) => {
      seen.push(key);
      return lost();
    };
    const page = openPage(() => s);
    await expect(page.run('streak-freeze', fail)).rejects.toThrow('mất phản hồi');
    await expect(page.run('streak-freeze', fail)).rejects.toThrow('mất phản hồi');
    const reloaded = openPage(() => s);
    const ok = await reloaded.run('streak-freeze', echo);
    expect(seen).toEqual([ok, ok]);
    expect(await reloaded.run('streak-freeze', echo)).not.toBe(ok);
    expect(s.data.size).toBe(0);
  });

  it('máy chủ từ chối hẳn thì bỏ khoá; vòng quay và vé giữ lửa không dùng chung khoá', async () => {
    const s = fakeStorage();
    const page = openPage(() => s);
    const keys: string[] = [];
    const press = (action: 'spin' | 'streak-freeze', error: Error) =>
      page
        .run(action, async (key) => {
          keys.push(key);
          throw error;
        })
        .catch(() => undefined);
    await press('spin', new Error('mạng'));
    await press('streak-freeze', new Rejected());
    await press('streak-freeze', new Rejected());
    await press('spin', new Error('mạng'));
    expect(keys[3]).toBe(keys[0]);
    expect(new Set(keys).size).toBe(3);
  });

  it('hạn 15 phút tính từ lần bấm đầu, bấm lại không gia hạn, kể cả sau khi tải lại', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const s = fakeStorage();
    const keys: string[] = [];
    const press = () =>
      openPage(() => s)
        .run('spin', (key) => {
          keys.push(key);
          return lost();
        })
        .catch(() => undefined);
    await press();
    vi.setSystemTime(Date.now() + HELD_KEY_MS - 1000);
    await press();
    vi.setSystemTime(Date.now() + 2000);
    await press();
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('lượt cũ về muộn không xoá khoá của lượt mới đang chờ', async () => {
    const s = fakeStorage();
    const page = openPage(() => s);
    let finishOld!: () => void;
    const old = page.run('spin', (key) => new Promise<string>((r) => (finishOld = () => r(key))));
    await page.run('spin', echo);
    let second = '';
    await page
      .run('spin', (key) => {
        second = key;
        return lost();
      })
      .catch(() => undefined);
    finishOld();
    expect(await old).not.toBe(second);
    expect(await page.run('spin', echo)).toBe(second);
  });

  const blocked = (): FakeStorage => {
    throw new Error('SecurityError');
  };
  const full = (): FakeStorage => ({
    ...fakeStorage(),
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  });
  it.each([
    ['trình duyệt chặn sessionStorage', blocked],
    ['ghi bị từ chối vì đầy', full],
  ])('%s: vẫn giữ khoá trong bộ nhớ trang, không ném', async (_name, storage) => {
    const page = openPage(storage);
    const keys: string[] = [];
    const press = (then: (key: string) => Promise<string>) =>
      page
        .run('spin', (key) => {
          keys.push(key);
          return then(key);
        })
        .catch(() => undefined);
    await press(lost);
    await press(echo);
    await press(echo);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it.each(['rác', 'null', '{}', '{"key":"","at":9e15}', '{"key":"key-hop-le-1"}'])('giá trị lưu hỏng (%s) thì cấp khoá mới', async (raw) => {
    const s = fakeStorage({ 'tubu_held_key:spin': raw });
    expect(await openPage(() => s).run('spin', echo)).toMatch(/^key-\d{8}$/);
  });
});
