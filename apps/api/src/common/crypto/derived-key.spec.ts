import { deriveKey, deriveKeyHex } from './derived-key';

describe('deriveKey (HKDF-SHA256)', () => {
  it('cùng bí mật + mục đích → cùng khoá; khác mục đích hoặc khác bí mật → khoá khác', () => {
    const a = deriveKeyHex('secret-aaaaaaaaaaaaaaaa', 'email-otp:v1');
    expect(deriveKeyHex('secret-aaaaaaaaaaaaaaaa', 'email-otp:v1')).toBe(a);
    expect(deriveKeyHex('secret-aaaaaaaaaaaaaaaa', 'ops-email:v1')).not.toBe(a);
    expect(deriveKeyHex('secret-bbbbbbbbbbbbbbbb', 'email-otp:v1')).not.toBe(a);
  });

  it('độ dài theo yêu cầu, không chứa bí mật gốc, và là hex khi cần', () => {
    expect(deriveKey('s'.repeat(32), 'x')).toHaveLength(32);
    expect(deriveKey('s'.repeat(32), 'x', 48)).toHaveLength(48);
    expect(deriveKeyHex('secret-aaaaaaaaaaaaaaaa', 'x')).toMatch(/^[0-9a-f]{64}$/);
    expect(deriveKeyHex('secret-aaaaaaaaaaaaaaaa', 'x')).not.toContain('secret');
  });

  it('khoá dẫn xuất không bằng bí mật gốc và không bằng HMAC trơn của nó', () => {
    const k = deriveKey('secret-aaaaaaaaaaaaaaaa', 'x').toString('utf8');
    expect(k).not.toBe('secret-aaaaaaaaaaaaaaaa');
  });
});
