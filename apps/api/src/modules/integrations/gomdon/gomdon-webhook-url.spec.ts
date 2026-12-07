import { maskWebhookUrl, scrubWebhookUrl } from './gomdon-webhook-url';

const SECRET = 'S3cretPathToken99';
const BASE = 'https://api.tubutree.test/api/webhooks/gomdon';

describe('maskWebhookUrl: log chỉ được thấy URL đã che', () => {
  it('secret ở cuối đường dẫn bị thay bằng ***, không còn trong kết quả', () => {
    const out = maskWebhookUrl(`${BASE}/${SECRET}`);
    expect(out).toBe(`${BASE}/***`);
    expect(out).not.toContain(SECRET);
  });

  it('đường dẫn trơn (không secret) giữ nguyên, kể cả có dấu / ở cuối', () => {
    expect(maskWebhookUrl(BASE)).toBe(BASE);
    expect(maskWebhookUrl(`${BASE}/`)).toBe(BASE);
  });

  it('token ở query bị che cả khoá lẫn giá trị: chỉ còn ?***', () => {
    const out = maskWebhookUrl(`${BASE}?token=${SECRET}&x=1`);
    expect(out).toBe(`${BASE}?***`);
    expect(out).not.toContain(SECRET);
    expect(out).not.toContain('token');
  });

  it('secret ở đường dẫn lẫn query: cả hai đều bị che', () => {
    const out = maskWebhookUrl(`${BASE}/${SECRET}?token=${SECRET}`);
    expect(out).toBe(`${BASE}/***?***`);
  });

  it('secret mã hoá phần trăm vẫn bị che (che theo vị trí, không theo nội dung)', () => {
    const encoded = encodeURIComponent('a b/c+d=e');
    const out = maskWebhookUrl(`${BASE}/${encoded}`);
    expect(out).toBe(`${BASE}/***`);
  });

  it('thông tin đăng nhập trong URL (user:pass@) không lọt ra kết quả', () => {
    const out = maskWebhookUrl(`https://bot:hunter2pass@api.tubutree.test/api/webhooks/gomdon/${SECRET}`);
    expect(out).not.toContain('hunter2pass');
    expect(out).not.toContain('bot:');
    expect(out).toBe(`https://api.tubutree.test/api/webhooks/gomdon/***`);
  });

  it('chỉ phần cuối là secret: các đoạn đường dẫn trước đó giữ nguyên để còn dò lỗi', () => {
    expect(maskWebhookUrl('https://h.test/a/b/c/' + SECRET)).toBe('https://h.test/a/b/c/***');
  });

  it('URL hỏng hoặc rỗng → chuỗi cố định, không ném và không in lại nguyên văn', () => {
    for (const raw of ['', 'không phải url', '/api/webhooks/gomdon/' + SECRET, 'http://']) {
      const out = maskWebhookUrl(raw);
      expect(out).toBe('(URL không hợp lệ)');
      expect(out).not.toContain(SECRET);
    }
  });
});

describe('scrubWebhookUrl: che URL và secret nếu Gomdon/axios lặp lại trong thông điệp lỗi', () => {
  const raw = `${BASE}/${SECRET}`;

  it('URL nguyên văn trong thông điệp được thay bằng bản đã che (nhiều lần xuất hiện đều che)', () => {
    const out = scrubWebhookUrl(`POST ${raw} thất bại; thử lại ${raw}`, raw);
    expect(out).toBe(`POST ${BASE}/*** thất bại; thử lại ${BASE}/***`);
    expect(out).not.toContain(SECRET);
  });

  it('secret đứng riêng (không kèm URL) cũng bị che', () => {
    const out = scrubWebhookUrl(`Gomdon báo: mã ${SECRET} sai định dạng`, raw);
    expect(out).toBe('Gomdon báo: mã *** sai định dạng');
  });

  it('secret lặp lại ở dạng mã hoá phần trăm hoặc đã giải mã đều bị che', () => {
    const odd = 'p@ss word/Tok+en';
    const encodedRaw = `${BASE}/${encodeURIComponent(odd)}`;
    const text = `lỗi ${encodeURIComponent(odd)} và ${odd} và ${decodeURIComponent(encodeURIComponent(odd))}`;
    const out = scrubWebhookUrl(text, encodedRaw);
    expect(out).not.toContain(odd);
    expect(out).not.toContain(encodeURIComponent(odd));
    expect(out).toBe('lỗi *** và *** và ***');
  });

  it('token ở query: giá trị bị che dù xuất hiện riêng lẻ trong thông điệp', () => {
    const q = `${BASE}?token=${SECRET}`;
    const out = scrubWebhookUrl(`Request to ${q} failed; token=${SECRET}`, q);
    expect(out).not.toContain(SECRET);
    expect(out).toBe(`Request to ${BASE}?*** failed; token=***`);
  });

  it('mọi giá trị query đủ dài (kể cả khoá thứ hai) đều bị che', () => {
    const q = `${BASE}?token=${SECRET}&sig=AnotherLongSig77`;
    const out = scrubWebhookUrl('x AnotherLongSig77 y ' + SECRET, q);
    expect(out).toBe('x *** y ***');
  });

  it('giá trị ngắn hơn 6 ký tự không bị che đại trà (không phá thông điệp: "page=1" không xoá mọi số 1)', () => {
    const q = `${BASE}?page=1`;
    const out = scrubWebhookUrl('HTTP 500 sau 1 lần thử, 11 đơn', q);
    expect(out).toBe('HTTP 500 sau 1 lần thử, 11 đơn');
  });

  it('đường dẫn trơn (không secret): thông điệp không bị đổi gì ngoài URL nguyên văn', () => {
    expect(scrubWebhookUrl(`gomdon lỗi ở ${BASE}`, BASE)).toBe(`gomdon lỗi ở ${BASE}`);
    expect(scrubWebhookUrl('gomdon lỗi', BASE)).toBe('gomdon lỗi');
  });

  it('URL không đọc được: chỉ che nguyên văn, không ném', () => {
    expect(() => scrubWebhookUrl('lỗi not-a-url', 'not-a-url')).not.toThrow();
    expect(scrubWebhookUrl('lỗi not-a-url', 'not-a-url')).toBe('lỗi (URL không hợp lệ)');
  });

  it('thông điệp rỗng hoặc không nhắc secret → giữ nguyên', () => {
    expect(scrubWebhookUrl('', raw)).toBe('');
    expect(scrubWebhookUrl('Mã token không đúng', raw)).toBe('Mã token không đúng');
  });
});
