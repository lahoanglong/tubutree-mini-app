import { MemoryConsentReplayStore, RedisConsentReplayStore, consentReplayKey } from './consent-replay.store';

describe('consentReplayKey', () => {
  it('băm chữ ký: không lộ chữ ký thô, chữ ký khác nhau ra khoá khác nhau, hoa/thường như nhau', () => {
    const a = consentReplayKey('ABCDEF');
    expect(a).not.toContain('abcdef');
    expect(a).toBe(consentReplayKey('abcdef'));
    expect(a).not.toBe(consentReplayKey('abcdee'));
  });
});

describe('MemoryConsentReplayStore', () => {
  it('chưa nhớ thì seen=false; nhớ rồi thì true tới hết TTL', async () => {
    let now = 1_000;
    const s = new MemoryConsentReplayStore(() => now);
    await expect(s.seen('k')).resolves.toBe(false);
    await s.remember('k', 7 * 86_400_000);
    await expect(s.seen('k')).resolves.toBe(true);
    now += 7 * 86_400_000 + 1;
    await expect(s.seen('k')).resolves.toBe(false);
  });
});

describe('RedisConsentReplayStore', () => {
  it('seen đọc EXISTS, remember ghi SET PX trên kết nối BullMQ', async () => {
    const client = { exists: jest.fn().mockResolvedValue(1), set: jest.fn().mockResolvedValue('OK') };
    const s = new RedisConsentReplayStore({ client: Promise.resolve(client) } as never);
    await expect(s.seen('k')).resolves.toBe(true);
    await s.remember('k', 5000);
    expect(client.set).toHaveBeenCalledWith(expect.stringContaining('k'), '1', 'PX', 5000);
    client.exists.mockResolvedValue(0);
    await expect(s.seen('k')).resolves.toBe(false);
  });
});
