// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm, click, confirmDialog, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import type { PartnerSyncReport, PartnerSyncRun } from '@/lib/admin-client';
import { PartnerSyncCard, partnerSyncChanges, partnerSyncConfirmText } from './partner-sync-card';

const report = (over: Partial<PartnerSyncReport> = {}): PartnerSyncReport => ({
  source: 'chodeli',
  mode: 'dry-run',
  feed: { items: 120, complete: true },
  planned: { create: 2, price: 5, stockUp: 1, stockOut: 0, hide: 0, unhide: 0, adopt: 0, reject: 0, keptOff: 0, newOutOfStock: 0, hideBlocked: 0, createBlocked: 0, priceBlocked: 0 },
  written: { create: 0, price: 0, stock: 0, hide: 0, unhide: 0, adopt: 0, conflict: 0 },
  halted: [],
  samples: { create: [], price: [], hide: [], reject: [] },
  ...over,
});
const runOf = (id: string, r: PartnerSyncReport | null, status: PartnerSyncRun['status'] = 'DONE'): PartnerSyncRun => ({
  id,
  mode: r?.mode ?? 'dry-run',
  trigger: 'admin',
  status,
  error: status === 'FAILED' ? 'ERP không trả lời' : null,
  startedAt: '2026-12-20T12:00:00.000Z',
  finishedAt: status === 'RUNNING' ? null : '2026-12-20T12:00:05.000Z',
  report: r,
});

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

/**
 * Máy chủ giả: POST mở lượt `run-N`, GET `?runId=` trả lượt đó đã xong với báo cáo `reports[N-1]`. `cutIn`: lượt mới nhất của nguồn
 * là lượt khác (lịch tự chạy chen vào ngay sau).
 */
function mount(opts: { priceOnly?: boolean; missingEnv?: string[]; enabled?: boolean; reports?: PartnerSyncReport[]; runStatus?: number; failed?: boolean; cutIn?: boolean }) {
  let n = 0;
  const reports = opts.reports ?? [report()];
  const mine = () => runOf(`run-${n}`, opts.failed ? null : reports[n - 1]!, opts.failed ? 'FAILED' : 'DONE');
  const overview = (withRun: boolean) => ({
    body: {
      enabled: opts.enabled ?? true,
      priceOnly: opts.priceOnly ?? true,
      sources: [
        { source: 'chodeli', missingEnv: opts.missingEnv ?? [], latest: n === 0 ? null : opts.cutIn ? runOf('cron-run', null, 'RUNNING') : mine(), lastApply: null },
        { source: 'lveb', latest: null, lastApply: null },
      ],
      run: withRun && n > 0 ? mine() : null,
    },
  });
  const m = mockFetch({
    '/admin/partner-sync/': () => {
      if (opts.runStatus) return { status: opts.runStatus, body: { message: 'Đang có lượt đồng bộ chạy' } };
      n += 1;
      return { status: 202, body: { runId: `run-${n}` } };
    },
    '/admin/partner-sync?runId=': () => overview(true),
    '/admin/partner-sync': () => overview(false),
  });
  vi.stubGlobal('fetch', vi.fn(m.fn));
  const r = render(<PartnerSyncCard />);
  mounted.push(r);
  return { r, m };
}
const runButton = (r: Rendered, source: string) => r.container.querySelector<HTMLButtonElement>(`[data-partner-sync-source="${source}"] button`)!;
const posts = (m: ReturnType<typeof mockFetch>) => m.calls.filter((c) => c.init?.method === 'POST').map((c) => ({ url: c.url, body: JSON.parse(String(c.init?.body)) }));
const note = (r: Rendered) => r.container.querySelector('[data-partner-sync-note]')?.textContent ?? '';

describe('PartnerSyncCard', () => {
  it('mỗi nguồn một dòng, một nút "Đồng bộ ngay" cao ≥44px', async () => {
    const { r } = mount({});
    await flush();
    const rows = r.container.querySelectorAll('[data-partner-sync-source]');
    expect([...rows].map((x) => x.querySelector('p')?.textContent)).toEqual(['Chợ Deli', 'Hoa La Vie Est Belle']);
    for (const b of r.container.querySelectorAll('button')) {
      expect(b.textContent).toBe('Đồng bộ ngay');
      expect(b.className).toContain('min-h-[44px]');
    }
    expect(r.container.textContent).toContain('Chưa ghi lần nào');
  });

  it('"Đồng bộ ngay": xem thử trước, hỏi xác nhận có số, đồng ý mới ghi', async () => {
    const { r, m } = mount({ reports: [report(), report({ mode: 'apply', written: { create: 2, price: 5, stock: 1, hide: 0, unhide: 0, adopt: 0, conflict: 0 } })] });
    await flush();
    click(runButton(r, 'chodeli'));
    await flush();
    await flush();
    expect(posts(m)).toEqual([{ url: expect.stringContaining('/admin/partner-sync/chodeli/run'), body: { apply: false } }]);
    expect(confirmDialog()?.textContent).toContain('Sẽ đổi giá 5 · tồn 1 · thêm 2.');
    answerConfirm(true);
    await flush();
    await flush();
    expect(posts(m)[1]).toEqual({ url: expect.stringContaining('/admin/partner-sync/chodeli/run'), body: { apply: true } });
    expect(note(r)).toBe('Chợ Deli: đã đổi giá 5 · tồn 1 · thêm 2.');
  });

  it('huỷ ở hộp xác nhận: không ghi', async () => {
    const { r, m } = mount({});
    await flush();
    click(runButton(r, 'chodeli'));
    await flush();
    await flush();
    answerConfirm(false);
    await flush();
    expect(posts(m)).toHaveLength(1);
  });

  it('lượt khác chen vào ngay sau: vẫn đọc đúng kết quả lượt của mình, không chờ mãi', async () => {
    const { r } = mount({ cutIn: true, enabled: false });
    await flush();
    click(runButton(r, 'chodeli'));
    await flush();
    await flush();
    expect(note(r)).toContain('Chợ Deli: sẽ đổi giá 5 · tồn 1 · thêm 2.');
    expect(runButton(r, 'chodeli').disabled).toBe(false);
  });

  it('ẩn quá mức an toàn: hộp xác nhận nói rõ số, lượt ghi gửi kèm mã lượt xem thử', async () => {
    const big = report({ planned: { ...report().planned, create: 0, price: 0, stockUp: 0, hideBlocked: 412 }, halted: ['TOO_MANY_HIDES'] });
    const { r, m } = mount({ reports: [big, report({ mode: 'apply' })] });
    await flush();
    click(runButton(r, 'chodeli'));
    await flush();
    await flush();
    expect(confirmDialog()?.textContent).toContain('Ẩn 412 món ngừng bán: nhiều hơn mức an toàn.');
    answerConfirm(true);
    await flush();
    expect(posts(m)[1]!.body).toEqual({ apply: true, confirmRunId: 'run-1' });
  });

  it('cờ tắt: chỉ báo số xem thử, không hỏi, không ghi', async () => {
    const { r, m } = mount({ enabled: false });
    await flush();
    click(runButton(r, 'chodeli'));
    await flush();
    await flush();
    expect(confirmDialog()).toBeNull();
    expect(posts(m)).toHaveLength(1);
    expect(note(r)).toContain('đang tắt nên chỉ xem thử');
  });

  it('đã khớp nguồn: báo không có gì để đổi, không hỏi', async () => {
    const zero = report({ planned: { ...report().planned, create: 0, price: 0, stockUp: 0 } });
    const { r } = mount({ reports: [zero] });
    await flush();
    click(runButton(r, 'chodeli'));
    await flush();
    await flush();
    expect(confirmDialog()).toBeNull();
    expect(note(r)).toBe('Chợ Deli: đã khớp với nguồn, không có gì để đổi.');
  });

  it('lượt lỗi và lượt đang chạy (409): hiện câu lỗi', async () => {
    const failed = mount({ failed: true });
    await flush();
    click(runButton(failed.r, 'chodeli'));
    await flush();
    await flush();
    expect(note(failed.r)).toBe('Chợ Deli: lượt đồng bộ lỗi (ERP không trả lời).');

    const busy = mount({ runStatus: 409 });
    await flush();
    click(runButton(busy.r, 'lveb'));
    await flush();
    expect(busy.r.container.querySelector('[data-partner-sync-note] [role="alert"]')).not.toBeNull();
  });

  it('máy chủ thiếu biến: nêu đúng tên biến, khoá nút của nguồn đó, nguồn kia vẫn bấm được', async () => {
    const { r } = mount({ missingEnv: ['CHODELI_BASE_URL', 'CHODELI_BRANCH_CODE'] });
    await flush();
    expect(r.container.querySelector('[data-partner-sync-source="chodeli"]')?.textContent).toContain('Máy chủ thiếu biến CHODELI_BASE_URL, CHODELI_BRANCH_CODE.');
    expect(runButton(r, 'chodeli').disabled).toBe(true);
    expect(runButton(r, 'lveb').disabled).toBe(false);
  });

  it('chỉ khớp giá mà nguồn không trả giá món nào: không được nói "đã khớp"', async () => {
    const empty = report({ priceOnly: true, halted: ['EMPTY_FEED'], planned: { ...report().planned, create: 0, price: 0, stockUp: 0 } });
    const { r } = mount({ reports: [empty] });
    await flush();
    click(runButton(r, 'chodeli'));
    await flush();
    await flush();
    expect(note(r)).toBe('Chợ Deli: nguồn không trả đủ giá, chưa đổi giá món nào.');
    expect(partnerSyncConfirmText(report({ priceOnly: true, halted: ['FEED_INCOMPLETE'] }))).toContain('Nguồn đọc chưa trọn: có món chưa được khớp giá.');
  });

  it('câu mô tả theo chế độ; chỉ khớp giá thì hộp xác nhận nói số món không có giá ở nguồn', async () => {
    const only = mount({});
    await flush();
    expect(only.r.container.textContent).toContain('Chỉ khớp giá, không ẩn hay thêm món.');
    const full = mount({ priceOnly: false });
    await flush();
    expect(full.r.container.textContent).toContain('Giá, tồn, món mới và món ngừng bán.');
    const planned = { ...report().planned, create: 0, stockUp: 0, price: 124, missing: 320 };
    expect(partnerSyncConfirmText(report({ priceOnly: true, planned }))).toBe('Sẽ đổi giá 124.\n320 món đang bán không có giá ở nguồn: giữ nguyên.');
  });

  it('còn món không có giá ở nguồn: báo số đó, không nói "đã khớp"; dòng nguồn cũng hiện số', async () => {
    const zero = report({ priceOnly: true, planned: { ...report().planned, create: 0, price: 0, stockUp: 0, missing: 457 } });
    const { r } = mount({ reports: [zero] });
    await flush();
    click(runButton(r, 'chodeli'));
    await flush();
    await flush();
    expect(note(r)).toBe('Chợ Deli: 457 món không có giá ở nguồn. Các món còn lại không có gì để đổi.');
    expect(r.container.querySelector('[data-partner-sync-source="chodeli"] [data-partner-sync-missing]')?.textContent).toBe('457 món không có giá ở nguồn');
    expect(r.container.textContent).not.toContain('đã khớp');
  });

  const short = (over: Partial<PartnerSyncReport> = {}) =>
    report({
      priceOnly: true,
      feed: { items: 3, complete: true, priced: 3, short: { now: 3, before: 140 } },
      halted: ['SOURCE_SHORT'],
      planned: { ...report().planned, create: 0, price: 0, stockUp: 0, priceBlocked: 2, missing: 457 },
      ...over,
    });

  it('nguồn hụt: hộp xác nhận nói hai số, bấm Ghi gửi kèm mã lượt; dòng nguồn báo chưa ghi giá', async () => {
    const { r, m } = mount({ reports: [short(), short({ mode: 'apply' })] });
    await flush();
    click(runButton(r, 'chodeli'));
    await flush();
    await flush();
    expect(r.container.querySelector('[data-partner-sync-short]')?.textContent).toBe('Chưa ghi giá: nguồn chỉ còn 3 món có giá, lượt trước 140');
    expect(confirmDialog()?.textContent).toContain('Nguồn chỉ còn 3 món có giá, lượt trước 140. Bấm Ghi là đồng ý đổi giá 2 món theo nguồn này.');
    answerConfirm(true);
    await flush();
    await flush();
    expect(posts(m)[1]!.body).toEqual({ apply: true, confirmRunId: 'run-1' });
    expect(note(r)).toBe('Chợ Deli: nguồn chỉ còn 3 món có giá, lượt trước 140. Chưa ghi giá món nào.');
  });

  it('chỉ có giá khuyến mãi phải bỏ: không nói "đã khớp", hộp xác nhận nêu số; nguồn hụt cũng nêu', async () => {
    const planned = { ...report().planned, create: 0, price: 0, stockUp: 0, clearSale: 10 };
    const { r } = mount({ reports: [report({ priceOnly: true, planned })] });
    await flush();
    click(runButton(r, 'chodeli'));
    await flush();
    await flush();
    expect(confirmDialog()?.textContent).toContain('Sẽ bỏ khuyến mãi 10.');
    answerConfirm(false);
    await flush();
    const text = partnerSyncConfirmText(short({ planned: { ...planned, priceBlocked: 0, clearSale: 3 } }));
    expect(text).toContain('Bấm Ghi là đồng ý đổi giá 0 món và bỏ khuyến mãi 3 món theo nguồn này.');
  });

  it('nguồn trống đúng lúc bấm Ghi: báo chưa đổi giá, không báo xanh', async () => {
    const { r } = mount({ reports: [report({ priceOnly: true }), report({ priceOnly: true, mode: 'apply', halted: ['EMPTY_FEED'] })] });
    await flush();
    click(runButton(r, 'chodeli'));
    await flush();
    await flush();
    answerConfirm(true);
    await flush();
    await flush();
    expect(note(r)).toBe('Chợ Deli: nguồn không trả đủ giá, chưa đổi giá món nào.');
  });

  it('nguồn hụt khi cờ tắt: chỉ báo, không hỏi', async () => {
    const { r } = mount({ enabled: false, reports: [short()] });
    await flush();
    click(runButton(r, 'chodeli'));
    await flush();
    await flush();
    expect(confirmDialog()).toBeNull();
    expect(note(r)).toBe('Chợ Deli: nguồn chỉ còn 3 món có giá, lượt trước 140. Chưa ghi giá món nào.');
  });

  it('nguồn đọc chưa trọn: dòng nguồn nêu trang lỗi, lý do, và số trang còn lại', async () => {
    const errors = [
      { url: 'https://lavieestbelle.vn/collections/bo-hoa', reason: 'HTTP 503' },
      { url: 'https://lavieestbelle.vn/collections/nen', reason: 'đọc được 2/57 món' },
    ];
    const { r } = mount({ enabled: false, reports: [report({ priceOnly: true, feed: { items: 120, complete: false, errors, errorCount: 5 }, halted: ['FEED_INCOMPLETE'] })] });
    await flush();
    click(runButton(r, 'chodeli'));
    await flush();
    await flush();
    const el = r.container.querySelector('[data-partner-sync-source="chodeli"] [data-partner-sync-errors]');
    expect(el?.textContent).toBe('Đọc chưa trọn: /collections/bo-hoa (HTTP 503) và 4 trang khác');
    expect(el?.querySelector('a')?.getAttribute('href')).toBe('https://lavieestbelle.vn/collections/bo-hoa');
  });

  it('nguồn đọc trọn mà có trang món lỗi: không báo chưa trọn', async () => {
    const { r } = mount({ enabled: false, reports: [report({ feed: { items: 120, complete: true, errors: [{ url: 'https://lavieestbelle.vn/products/x', reason: 'HTTP 500' }], errorCount: 1 } })] });
    await flush();
    click(runButton(r, 'chodeli'));
    await flush();
    await flush();
    expect(r.container.querySelector('[data-partner-sync-errors]')).toBeNull();
  });

  describe('ảnh ERP không còn gửi', () => {
    const zero = { ...report().planned, price: 0, stockUp: 0, stockOut: 0, create: 0 };
    const blocked = (price: number) => report({ priceOnly: true, planned: { ...zero, price, photoBlocked: 2 }, samples: { ...report().samples, photo: ['Lá é (kg)', 'Lá chuối (kg)'] } });
    const wrote = report({ mode: 'apply', priceOnly: true });
    const open = async (dry: PartnerSyncReport) => {
      const x = mount({ reports: [dry, wrote] });
      await flush();
      click(runButton(x.r, 'chodeli'));
      await flush();
      await flush();
      return x;
    };
    const answer = async (ok: boolean) => {
      answerConfirm(ok);
      await flush();
      await flush();
    };

    it('nói số món gỡ và thêm ảnh', () => {
      expect(partnerSyncChanges(report({ planned: { ...zero, photoClear: 3, photoFill: 2 } }), 'planned')).toBe('gỡ ảnh 3 · thêm ảnh 2');
    });

    it('đồng ý ghi giá không phải là đồng ý gỡ ảnh, câu gỡ ảnh hỏi riêng', async () => {
      const { m } = await open(blocked(5));
      expect(confirmDialog()?.textContent).toContain('Sẽ đổi giá 5.');
      expect(confirmDialog()?.textContent).not.toContain('Gỡ ảnh');
      await answer(true);
      expect(confirmDialog()?.textContent).toContain('Gỡ ảnh 2 món?');
      await answer(false);
      expect(posts(m)[1]!.body).toEqual({ apply: true });
    });

    it('thẻ nói còn bao nhiêu món ERP không gửi ảnh', async () => {
      const { r } = await open(blocked(0));
      expect(r.container.querySelector('[data-partner-sync-photos]')?.textContent).toBe('2 món ERP không gửi ảnh, web còn giữ ảnh cũ');
    });

    it('đồng ý gỡ: hộp hỏi nêu tên từng món, gửi kèm mã lượt xem thử và clearPhotos', async () => {
      const { m } = await open(blocked(0));
      expect(confirmDialog()?.textContent).toContain('Gỡ ảnh 2 món?');
      expect(confirmDialog()?.textContent).toContain('Lá é (kg)\nLá chuối (kg)');
      await answer(true);
      expect(posts(m)[1]!.body).toEqual({ apply: true, confirmRunId: 'run-1', clearPhotos: true });
    });

    it('chỉ có phần gỡ ảnh mà không đồng ý: không ghi gì', async () => {
      const { m } = await open(blocked(0));
      await answer(false);
      expect(posts(m)).toHaveLength(1);
    });
  });

  it('câu số: bỏ mục 0; phần bị chặn vì nguồn chưa trọn', () => {
    expect(partnerSyncChanges(report(), 'written')).toBe('không đổi gì');
    expect(partnerSyncConfirmText(report({ halted: ['FEED_INCOMPLETE'], planned: { ...report().planned, reject: 3 } }))).toBe(
      'Sẽ đổi giá 5 · tồn 1 · thêm 2.\nMón mới vào danh sách chờ duyệt, khách chưa thấy.\nNguồn đọc chưa trọn nên lượt này không ẩn món nào.\n3 dòng bị bỏ qua (giá lệch quá 5 lần, đổi đơn vị, mã trùng…).',
    );
  });
});
