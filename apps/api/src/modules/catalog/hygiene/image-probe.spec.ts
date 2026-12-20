import { mapWithLimit, probeImage, ProbeNetworkError, safeProbeTarget, type ProbeFetch, type ProbeResponse } from './image-probe';

const res = (status: number, contentType = 'image/jpeg', location: string | null = null): ProbeResponse => ({ status, contentType, location });

/** Trả lần lượt từng kết quả; phần tử là Error thì ném. Ghi lại mọi lần gọi. */
function scripted(steps: (ProbeResponse | Error)[]) {
  const calls: { url: string; method: string }[] = [];
  const fetch: ProbeFetch = async (url, method) => {
    calls.push({ url: url.toString(), method });
    const step = steps.shift();
    if (!step) throw new Error('hết kịch bản');
    if (step instanceof Error) throw step;
    return step;
  };
  return { fetch, calls };
}

const opts = (fetch: ProbeFetch) => ({ fetch, retryDelayMs: 0 });

describe('probeImage', () => {
  it('200 + image/* là ảnh tốt, chỉ một lần HEAD', async () => {
    const s = scripted([res(200)]);
    await expect(probeImage('https://cdn.example.com/a.jpg', opts(s.fetch))).resolves.toEqual({ ok: true });
    expect(s.calls).toEqual([{ url: 'https://cdn.example.com/a.jpg', method: 'HEAD' }]);
  });

  it('200 mà trả trang HTML: hỏng', async () => {
    const s = scripted([res(200, 'text/html; charset=utf-8')]);
    await expect(probeImage('https://cdn.example.com/a.jpg', opts(s.fetch))).resolves.toEqual({ ok: false, reason: 'link không trả về ảnh' });
  });

  it('404/410 hỏng ngay, không thử lại', async () => {
    const s = scripted([res(404, 'text/html')]);
    await expect(probeImage('https://cdn.example.com/a.jpg', opts(s.fetch))).resolves.toEqual({ ok: false, reason: 'ảnh không còn (HTTP 404)' });
    expect(s.calls).toHaveLength(1);
  });

  it('HEAD bị từ chối (405/403) thì hỏi lại bằng GET chỉ xin byte đầu', async () => {
    const s = scripted([res(405, ''), res(206, 'image/webp')]);
    await expect(probeImage('https://cdn.example.com/a.jpg', opts(s.fetch))).resolves.toEqual({ ok: true });
    expect(s.calls.map((c) => c.method)).toEqual(['HEAD', 'GET']);
  });

  it('theo chuyển hướng https, kiểm lại nơi đến; chuyển sang http hay IP nội bộ là hỏng', async () => {
    const ok = scripted([res(301, '', '/moi/a.jpg'), res(200)]);
    await expect(probeImage('https://cdn.example.com/a.jpg', opts(ok.fetch))).resolves.toEqual({ ok: true });
    expect(ok.calls[1]!.url).toBe('https://cdn.example.com/moi/a.jpg');

    for (const loc of ['http://cdn.example.com/a.jpg', 'https://127.0.0.1/a.jpg', 'https://169.254.169.254/latest/meta-data', 'https://[::ffff:127.0.0.1]/a.jpg']) {
      const bad = scripted([res(302, '', loc)]);
      await expect(probeImage('https://cdn.example.com/a.jpg', opts(bad.fetch))).resolves.toEqual({ ok: false, reason: 'ảnh chuyển hướng sang link không an toàn' });
      expect(bad.calls).toHaveLength(1);
    }
  });

  it('chuyển hướng quá 3 lần: hỏng', async () => {
    const s = scripted([res(302, '', '/1'), res(302, '', '/2'), res(302, '', '/3'), res(302, '', '/4')]);
    await expect(probeImage('https://cdn.example.com/a.jpg', opts(s.fetch))).resolves.toEqual({ ok: false, reason: 'ảnh chuyển hướng quá nhiều lần' });
    expect(s.calls).toHaveLength(4);
  });

  it('lỗi tạm (5xx, 429, hết giờ, lỗi mạng) thử lại một lần: lần hai tốt thì tốt', async () => {
    const s = scripted([res(503, 'text/html'), res(200)]);
    await expect(probeImage('https://cdn.example.com/a.jpg', opts(s.fetch))).resolves.toEqual({ ok: true });
    const t = scripted([new ProbeNetworkError('timeout'), new ProbeNetworkError('timeout')]);
    await expect(probeImage('https://cdn.example.com/a.jpg', opts(t.fetch))).resolves.toEqual({ ok: false, reason: 'máy chủ ảnh không trả lời kịp' });
    expect(t.calls).toHaveLength(2);
    const n = scripted([new Error('ECONNRESET'), res(429, '')]);
    await expect(probeImage('https://cdn.example.com/a.jpg', opts(n.fetch))).resolves.toEqual({ ok: false, reason: 'máy chủ ảnh lỗi (HTTP 429)' });
  });

  it('DNS trỏ vào địa chỉ nội bộ: hỏng, không thử lại', async () => {
    const s = scripted([new ProbeNetworkError('blocked')]);
    await expect(probeImage('https://cdn.example.com/a.jpg', opts(s.fetch))).resolves.toEqual({ ok: false, reason: 'link ảnh trỏ vào địa chỉ nội bộ' });
    expect(s.calls).toHaveLength(1);
  });

  it('link không phải https hay IP nội bộ: không gọi mạng', async () => {
    const s = scripted([]);
    for (const u of ['http://cdn.example.com/a.jpg', 'https://10.1.2.3/a.jpg', 'rác']) {
      await expect(probeImage(u, opts(s.fetch))).resolves.toEqual({ ok: false, reason: 'link ảnh sai dạng' });
    }
    expect(s.calls).toHaveLength(0);
  });
});

describe('safeProbeTarget', () => {
  it('chỉ https công khai, bỏ #, không tài khoản', () => {
    expect(safeProbeTarget('https://a.example.com/x.jpg#y')?.toString()).toBe('https://a.example.com/x.jpg');
    expect(safeProbeTarget('https://u:p@a.example.com/x.jpg')).toBeNull();
    expect(safeProbeTarget('https://[fd00::1]/x.jpg')).toBeNull();
  });
});

describe('mapWithLimit', () => {
  it('giữ thứ tự và không vượt số việc cùng lúc', async () => {
    let active = 0;
    let peak = 0;
    const out = await mapWithLimit([5, 1, 4, 2, 3], 2, async (n) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, n));
      active--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30]);
    expect(peak).toBe(2);
    await expect(mapWithLimit([], 4, async () => 1)).resolves.toEqual([]);
  });
});
