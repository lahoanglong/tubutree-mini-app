// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ReviewsTab } from './reviews-tab';
import { SubscriptionsTab } from './subscriptions-tab';
import { answerConfirm, byText, click, confirmDialog, flush, pickRowMenu, render, selectValue, type Rendered } from '@/test-utils/dom';

const menuLabels = (article: Element) => {
  const trigger = article.querySelector('button[aria-haspopup="menu"]');
  if (!trigger) return [];
  click(trigger);
  const labels = Array.from(document.body.querySelectorAll('[role="menuitem"]'), (b) => b.textContent ?? '');
  click(trigger);
  return labels;
};

let mounted: Rendered[] = [];
const mount = (ui: Parameters<typeof render>[0]) => {
  const r = render(ui);
  mounted.push(r);
  return r;
};
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  mrrReply = { status: 404, body: { message: 'Không tìm thấy' } };
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Reply = { status?: number; body: unknown };
// Dải MRR của tab Gói định kỳ gọi thêm một đường riêng: ra ngoài `calls` để các ca danh sách đếm đúng lệnh, mặc định lỗi (dải ẩn).
let mrrReply: Reply = { status: 404, body: { message: 'Không tìm thấy' } };
function stub(handler: (url: string, init?: RequestInit) => Reply) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/admin/reports/review-funnel')) {
        return new Response(JSON.stringify({ enabled: false }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/admin/subscriptions/mrr')) {
        return new Response(JSON.stringify(mrrReply.body), { status: mrrReply.status ?? 200, headers: { 'Content-Type': 'application/json' } });
      }
      calls.push({ url, init });
      const r = handler(url, init);
      return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
  return calls;
}

const REVIEW = {
  id: 'r1',
  rating: 1,
  comment: 'Hàng dở, đừng mua',
  images: ['https://cdn.example.com/a.jpg', 'javascript:alert(1)'],
  videoUrl: 'https://cdn.example.com/v.mp4',
  isVisible: true,
  isVerified: true,
  createdAt: '2026-10-01T03:00:00.000Z',
  user: { id: 'u1', fullName: 'Nguyễn An', phone: '0900000001' },
  product: { id: 'p1', name: 'Nước rửa chén Lá Sả', slug: 'nuoc-rua-chen' },
};
const page = <T,>(data: T[], total = data.length, p = 1) => ({ data, meta: { page: p, limit: 20, total } });

// C-092 (A1-031): API có route ẩn/hiện đánh giá (§6.13) nhưng admin web không có màn nào để dùng.
describe('ReviewsTab', () => {
  it('liệt kê đánh giá: sao, nội dung, sản phẩm, khách, trạng thái; ảnh/video chỉ nhận https', async () => {
    const calls = stub(() => ({ body: page([REVIEW, { ...REVIEW, id: 'r2', rating: 5, isVisible: false, isVerified: false, images: [], videoUrl: null, comment: null }]) }));
    const { container } = mount(<ReviewsTab />);
    await flush();
    expect(calls[0]!.url).toContain('/admin/reviews?page=1&limit=20');
    const t = container.textContent ?? '';
    const stars = container.querySelector('[role="img"][aria-label="1 sao"]')!;
    expect(stars.querySelectorAll('svg')).toHaveLength(5);
    expect(stars.querySelectorAll('svg.fill-current')).toHaveLength(1);
    expect(t).toContain('Hàng dở, đừng mua');
    expect(t).toContain('Nước rửa chén Lá Sả');
    expect(t).toContain('Nguyễn An · 0900000001');
    expect(t).toContain('Đang hiện');
    expect(t).toContain('Đã ẩn');
    expect(t).toContain('Đã mua hàng');
    const imgs = Array.from(container.querySelectorAll('img')).map((i) => i.getAttribute('src'));
    expect(imgs).toEqual(['https://cdn.example.com/a.jpg']);
    const video = container.querySelector<HTMLAnchorElement>('a[href="https://cdn.example.com/v.mp4"]');
    expect(video?.getAttribute('rel')).toContain('noopener');
    expect(container.innerHTML).not.toContain('javascript:');
  });

  it('lọc: chip "Đã ẩn" và số sao gửi đúng tham số, về trang 1', async () => {
    const calls = stub(() => ({ body: page([REVIEW]) }));
    const { container } = mount(<ReviewsTab />);
    await flush();
    click(byText(container, 'button[role="tab"]', 'Đã ẩn'));
    await flush();
    expect(calls.at(-1)!.url).toContain('visibility=hidden');
    selectValue(container.querySelector('select[aria-label="Lọc theo số sao"]'), '1');
    await flush();
    expect(calls.at(-1)!.url).toContain('rating=1');
    expect(calls.at(-1)!.url).toContain('page=1');
  });

  it('ẩn đánh giá: hỏi xác nhận trước, chưa xác nhận thì CHƯA gọi API; xác nhận → POST /reviews/:id/visibility {isVisible:false} rồi tải lại', async () => {
    const calls = stub((url) => (url.includes('/visibility') ? { body: { ok: true, isVisible: false } } : { body: page([REVIEW]) }));
    const { container } = mount(<ReviewsTab />);
    await flush();
    pickRowMenu(container, 'Ẩn đánh giá');
    await flush();
    expect(confirmDialog()?.textContent).toContain('Nước rửa chén Lá Sả');
    expect(calls.some((c) => c.url.includes('/visibility'))).toBe(false);
    answerConfirm(true);
    await flush();
    const post = calls.find((c) => c.url.includes('/reviews/r1/visibility'))!;
    expect(post.init?.method).toBe('POST');
    expect(JSON.parse(String(post.init?.body))).toEqual({ isVisible: false });
    expect(calls.filter((c) => c.url.includes('/admin/reviews')).length).toBeGreaterThanOrEqual(2);
  });

  it('huỷ xác nhận → không gọi API', async () => {
    const calls = stub(() => ({ body: page([REVIEW]) }));
    const { container } = mount(<ReviewsTab />);
    await flush();
    pickRowMenu(container, 'Ẩn đánh giá');
    await flush();
    answerConfirm(false);
    await flush();
    expect(calls.some((c) => c.url.includes('/visibility'))).toBe(false);
  });

  it('đánh giá đang ẩn → nút "Hiện lại" gửi isVisible:true; lỗi từ API hiện nguyên văn', async () => {
    const calls = stub((url) =>
      url.includes('/visibility') ? { status: 404, body: { message: 'Không tìm thấy đánh giá.' } } : { body: page([{ ...REVIEW, isVisible: false }]) },
    );
    const { container } = mount(<ReviewsTab />);
    await flush();
    click(byText(container, 'button', 'Hiện lại'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(JSON.parse(String(calls.find((c) => c.url.includes('/visibility'))!.init?.body))).toEqual({ isVisible: true });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Không tìm thấy đánh giá.');
  });

  it('phân trang: tổng 45 → "Trang 1/3", bấm Sau gọi page=2', async () => {
    const calls = stub((url) => ({ body: page([REVIEW], 45, url.includes('page=2') ? 2 : 1) }));
    const { container } = mount(<ReviewsTab />);
    await flush();
    expect(container.textContent).toContain('Trang 1/3');
    click(byText(container, 'button', 'Sau'));
    await flush();
    expect(calls.at(-1)!.url).toContain('page=2');
    expect(container.textContent).toContain('Trang 2/3');
  });

  it('danh sách rỗng và lỗi tải', async () => {
    stub(() => ({ body: page([]) }));
    const a = mount(<ReviewsTab />);
    await flush();
    expect(a.container.textContent).toMatch(/không có đánh giá nào/i);

    stub(() => ({ status: 500, body: { message: 'Lỗi máy chủ' } }));
    const b = mount(<ReviewsTab />);
    await flush();
    expect(b.container.querySelector('[role="alert"]')?.textContent).toContain('Lỗi máy chủ');
  });
});

const SUB = {
  id: 's1',
  status: 'ACTIVE',
  quantity: 2,
  intervalWeeks: 4,
  nextRunAt: '2026-11-01T00:00:00.000Z',
  lastOrderId: 'o9',
  createdAt: '2026-09-01T00:00:00.000Z',
  user: { id: 'u1', fullName: 'Nguyễn An', phone: '0900000001' },
  variation: { id: 'v1', name: 'Chai 500ml', sku: 'NRC-500', product: { id: 'p1', name: 'Nước rửa chén Lá Sả' } },
};

describe('ReviewsTab — ảnh theo đường dẫn (L3-03)', () => {
  it('đánh giá đang hiện: ảnh mở thẳng qua đường dẫn công khai của API, không tải qua token', async () => {
    const r = { ...REVIEW, images: ['/reviews/r1/images/0?v=0123456789'], videoUrl: null };
    const calls = stub(() => ({ body: page([r]) }));
    const { container } = mount(<ReviewsTab />);
    await flush();
    expect(container.querySelector('img')?.getAttribute('src')).toMatch(/\/reviews\/r1\/images\/0\?v=0123456789$/);
    expect(calls).toHaveLength(1);
  });

  it('đánh giá đã ẩn: ảnh lấy qua route admin bằng fetch có token rồi hiện blob', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:review-hidden');
    URL.revokeObjectURL = vi.fn();
    const hidden = { ...REVIEW, id: 'r2', isVisible: false, images: ['/admin/reviews/r2/images/0?v=0123456789'], videoUrl: null };
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.includes('/admin/reviews/r2/images/0')) return new Response('x', { status: 200, headers: { 'Content-Type': 'image/png' } });
        return new Response(JSON.stringify(page([hidden])), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }),
    );
    const { container } = mount(<ReviewsTab />);
    for (let i = 0; i < 5; i++) await flush();
    expect(calls.some((u) => u.endsWith('/admin/reviews/r2/images/0?v=0123456789'))).toBe(true);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:review-hidden');
  });
});

// tubu-w3-01: Góc Sống Xanh — đánh giá ảnh chờ duyệt; duyệt mới hiện công khai và cộng Điểm Xanh, ảnh xấu thì ẩn (không bao giờ công khai).
describe('ReviewsTab — duyệt đánh giá ảnh (Góc Sống Xanh)', () => {
  const PENDING = {
    ...REVIEW,
    id: 'r9',
    rating: 5,
    comment: 'Khăn mềm, bé dùng không bị đỏ',
    images: [],
    videoUrl: null,
    isVisible: false,
    awaitingApproval: true,
    ecoTags: ['soft', 'baby_safe'],
    mediaKey: '[["0123456789"],null]',
  };

  it('chip "Chờ duyệt" gửi visibility=pending; dòng chờ có huy hiệu, thẻ cảm nhận, nút Duyệt', async () => {
    const calls = stub(() => ({ body: page([PENDING]) }));
    const { container } = mount(<ReviewsTab />);
    await flush();
    click(byText(container, 'button[role="tab"]', 'Chờ duyệt'));
    await flush();
    expect(calls.at(-1)!.url).toContain('visibility=pending');
    const t = container.textContent ?? '';
    const badges = Array.from(container.querySelectorAll('span')).map((el) => el.textContent);
    expect(badges).toContain('Chờ duyệt');
    expect(badges).not.toContain('Đã ẩn');
    expect(t).toContain('Mềm mịn · An toàn cho bé');
    expect(byText(container, 'button', 'Duyệt')).toBeTruthy();
    expect(menuLabels(container.querySelector('article')!)).toContain('Ẩn đánh giá');
  });

  it('Duyệt: hỏi xác nhận, POST /reviews/:id/approve, báo số điểm đã cộng rồi tải lại', async () => {
    const calls = stub((url) =>
      url.includes('/approve') ? { body: { ok: true, isVisible: true, alreadyApproved: false, rewardPoints: 100, rewardSkipped: null } } : { body: page([PENDING]) },
    );
    const { container } = mount(<ReviewsTab />);
    await flush();
    click(byText(container, 'button', 'Duyệt'));
    await flush();
    expect(confirmDialog()?.textContent).toContain('Nước rửa chén Lá Sả');
    expect(calls.some((c) => c.url.includes('/approve'))).toBe(false);
    answerConfirm(true);
    await flush();
    const post = calls.find((c) => c.url.includes('/reviews/r9/approve'))!;
    expect(post.init?.method).toBe('POST');
    expect(JSON.parse(String(post.init?.body))).toEqual({ mediaKey: '[["0123456789"],null]' });
    expect(container.querySelector('[role="status"]')?.textContent).toContain('cộng +100 Điểm Xanh');
    expect(calls.filter((c) => c.url.includes('/admin/reviews')).length).toBeGreaterThanOrEqual(2);
  });

  it('duyệt mà không cộng điểm: nói rõ lý do (vượt trần trong ngày)', async () => {
    stub((url) =>
      url.includes('/approve') ? { body: { ok: true, isVisible: true, alreadyApproved: false, rewardPoints: 0, rewardSkipped: 'DAILY_CAP' } } : { body: page([PENDING]) },
    );
    const { container } = mount(<ReviewsTab />);
    await flush();
    click(byText(container, 'button', 'Duyệt'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(container.querySelector('[role="status"]')?.textContent).toContain('đủ số đánh giá được cộng điểm trong ngày');
  });

  it('Ẩn đánh giá đang chờ gửi isVisible:false (ảnh không bao giờ lên công khai), không gọi approve', async () => {
    const calls = stub((url) => (url.includes('/visibility') ? { body: { ok: true, isVisible: false } } : { body: page([PENDING]) }));
    const { container } = mount(<ReviewsTab />);
    await flush();
    pickRowMenu(container, 'Ẩn đánh giá');
    await flush();
    const hideText = confirmDialog()?.textContent ?? '';
    expect(hideText).toContain('Khách chưa được cộng Điểm Xanh lúc này');
    expect(hideText).not.toContain('không được cộng Điểm Xanh');
    expect(hideText).not.toContain('Lưu ý');
    expect(hideText).not.toContain('Hiện lại = Duyệt');
    answerConfirm(true);
    await flush();
    expect(JSON.parse(String(calls.find((c) => c.url.includes('/reviews/r9/visibility'))!.init?.body))).toEqual({ isVisible: false });
    expect(calls.some((c) => c.url.includes('/approve'))).toBe(false);
  });

  describe('Ẩn đánh giá chờ duyệt: câu lưu ý Hiện lại = Duyệt theo ảnh/video còn lại của dòng', () => {
    const IMAGE_NOTE = 'Hiện lại = Duyệt: lên Trang chủ, cộng Điểm Xanh nếu đủ điều kiện';
    const VIDEO_NOTE = 'Hiện lại = Duyệt: hiện công khai, cộng Điểm Xanh nếu đủ điều kiện';
    const hideDialogText = async (row: Record<string, unknown>) => {
      const calls = stub(() => ({ body: page([row]) }));
      const m = mount(<ReviewsTab />);
      await flush();
      pickRowMenu(m.container, 'Ẩn đánh giá');
      await flush();
      const text = confirmDialog()?.textContent ?? '';
      answerConfirm(false);
      await flush();
      expect(calls.some((c) => c.url.includes('/visibility'))).toBe(false);
      m.unmount();
      mounted = mounted.filter((x) => x !== m);
      return text;
    };

    it('có ảnh: "Lưu ý — " rồi câu lên Trang chủ; không còn tiền tố "Lưu ý: "', async () => {
      const text = await hideDialogText({ ...PENDING, images: ['https://cdn.example.com/p.jpg'] });
      expect(text).toContain(`Lưu ý — ${IMAGE_NOTE}`);
      expect(text).not.toContain('Lưu ý: ');
      expect(text).toContain('Khách chưa được cộng Điểm Xanh lúc này');
    });

    it('chỉ có video: câu hiện công khai, không nói lên Trang chủ', async () => {
      const text = await hideDialogText({ ...PENDING, videoUrl: 'https://cdn.example.com/v.mp4' });
      expect(text).toContain(`Lưu ý — ${VIDEO_NOTE}`);
      expect(text).not.toContain('lên Trang chủ');
      expect(text).not.toContain('Lưu ý: ');
    });

    it('vừa ảnh vừa video: theo ảnh (lên Trang chủ)', async () => {
      const text = await hideDialogText({ ...PENDING, images: ['https://cdn.example.com/p.jpg'], videoUrl: 'https://cdn.example.com/v.mp4' });
      expect(text).toContain(`Lưu ý — ${IMAGE_NOTE}`);
      expect(text).not.toContain(VIDEO_NOTE);
    });

    it('không còn ảnh hay video: không thêm câu lưu ý (Hiện lại lúc này không đi qua Duyệt)', async () => {
      const text = await hideDialogText(PENDING);
      expect(text).toContain('Khách chưa được cộng Điểm Xanh lúc này');
      expect(text).not.toContain('Lưu ý');
      expect(text).not.toContain('Hiện lại = Duyệt');
    });
  });

  it('đánh giá ảnh cũ đang hiện, chưa duyệt: có "Đưa lên Trang chủ"; đã duyệt hay không ảnh thì không', async () => {
    const old = { ...REVIEW, id: 'r3', images: ['https://cdn.example.com/b.jpg'], videoUrl: null, approvedAt: null };
    stub(() => ({ body: page([old, { ...old, id: 'r4', approvedAt: '2026-11-18T03:00:00.000Z' }, { ...old, id: 'r5', images: [] }]) }));
    const { container } = mount(<ReviewsTab />);
    await flush();
    const feature = Array.from(container.querySelectorAll('article'), (a) => menuLabels(a).includes('Đưa lên Trang chủ'));
    expect(feature).toEqual([true, false, false]);
    expect(Array.from(container.querySelectorAll('button')).some((b) => b.textContent === 'Duyệt')).toBe(false);
  });

  it('khách vừa đổi ảnh (409): báo nguyên văn lỗi máy chủ, không báo đã duyệt', async () => {
    stub((url) =>
      url.includes('/approve') ? { status: 409, body: { message: 'Khách vừa đổi ảnh hoặc video của đánh giá này.' } } : { body: page([PENDING]) },
    );
    const { container } = mount(<ReviewsTab />);
    await flush();
    click(byText(container, 'button', 'Duyệt'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Khách vừa đổi ảnh');
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it('Hiện lại đánh giá đã ẩn gửi kèm dấu ảnh; Ẩn thì không', async () => {
    const calls = stub((url) =>
      url.includes('/visibility') ? { body: { ok: true, isVisible: true } } : { body: page([{ ...REVIEW, isVisible: false, mediaKey: 'k1' }]) },
    );
    const { container } = mount(<ReviewsTab />);
    await flush();
    click(byText(container, 'button', 'Hiện lại'));
    await flush();
    answerConfirm(true);
    await flush();
    expect(JSON.parse(String(calls.find((c) => c.url.includes('/visibility'))!.init?.body))).toEqual({ isVisible: true, mediaKey: 'k1' });
  });

  describe('"Hiện lại" đánh giá ảnh đã qua hàng chờ mà chưa duyệt', () => {
    const REAPPROVE = 'Hiện lại = Duyệt: lên Trang chủ, cộng Điểm Xanh nếu đủ điều kiện';
    const REAPPROVE_VIDEO = 'Hiện lại = Duyệt: hiện công khai, cộng Điểm Xanh nếu đủ điều kiện';
    const QUEUED = {
      ...REVIEW,
      id: 'r7',
      images: ['https://cdn.example.com/c.jpg'],
      videoUrl: null,
      isVisible: false,
      awaitingApproval: false,
      approvedAt: null,
      photoQueuedAt: '2026-11-18T02:00:00.000Z',
      mediaKey: 'k7',
    };
    const reshowText = async (row: Record<string, unknown>) => {
      const calls = stub(() => ({ body: page([row]) }));
      const m = mount(<ReviewsTab />);
      await flush();
      click(byText(m.container, 'button', 'Hiện lại'));
      await flush();
      const text = confirmDialog()?.textContent ?? '';
      answerConfirm(false);
      await flush();
      expect(calls.some((c) => c.url.includes('/visibility'))).toBe(false);
      m.unmount();
      mounted = mounted.filter((x) => x !== m);
      return text;
    };

    it('dòng đã qua hàng chờ (photoQueuedAt) mà chưa duyệt: hộp xác nhận ghi rõ Hiện lại = Duyệt', async () => {
      expect(await reshowText(QUEUED)).toContain(REAPPROVE);
    });

    it('đánh giá chỉ có video (không ảnh): vẫn là Hiện lại = Duyệt nhưng nói hiện công khai, không nói lên Trang chủ', async () => {
      const text = await reshowText({ ...QUEUED, images: [], videoUrl: 'https://cdn.example.com/v.mp4' });
      expect(text).toContain(REAPPROVE_VIDEO);
      expect(text).not.toContain('lên Trang chủ');
      expect(text).not.toContain(REAPPROVE);
    });

    it('đánh giá có ảnh: nói lên Trang chủ, không dùng câu của video', async () => {
      const text = await reshowText(QUEUED);
      expect(text).toContain(REAPPROVE);
      expect(text).not.toContain(REAPPROVE_VIDEO);
    });

    it('dòng thường (đã duyệt, chưa vào hàng chờ, hay không còn ảnh/video) giữ câu cũ, không nói là Duyệt', async () => {
      const plain = [
        { ...QUEUED, approvedAt: '2026-11-18T03:00:00.000Z' },
        { ...QUEUED, photoQueuedAt: null },
        { ...QUEUED, images: [], videoUrl: null },
      ];
      for (const row of plain) {
        const text = await reshowText(row);
        expect(text).toContain('Đánh giá sẽ hiện công khai và tính vào điểm sao của sản phẩm.');
        expect(text).not.toContain('Hiện lại = Duyệt');
      }
    });

    it('hiện lại xong: máy chủ trả kết quả duyệt → hiện câu approveResultText (số điểm đã cộng), rồi tải lại', async () => {
      const calls = stub((url) =>
        url.includes('/visibility')
          ? { body: { ok: true, isVisible: true, alreadyApproved: false, rewardPoints: 100, rewardSkipped: null } }
          : { body: page([QUEUED]) },
      );
      const { container } = mount(<ReviewsTab />);
      await flush();
      click(byText(container, 'button', 'Hiện lại'));
      await flush();
      answerConfirm(true);
      await flush();
      expect(JSON.parse(String(calls.find((c) => c.url.includes('/reviews/r7/visibility'))!.init?.body))).toEqual({ isVisible: true, mediaKey: 'k7' });
      expect(container.querySelector('[role="status"]')?.textContent).toContain('Đã duyệt đánh giá của Nguyễn An, cộng +100 Điểm Xanh.');
      expect(calls.filter((c) => c.url.includes('/admin/reviews')).length).toBeGreaterThanOrEqual(2);
    });

    it('hiện lại xong mà không đủ điều kiện thưởng: nói rõ lý do; kết quả thường (không có rewardPoints) thì không có câu báo', async () => {
      stub((url) =>
        url.includes('/visibility')
          ? { body: { ok: true, isVisible: true, alreadyApproved: false, rewardPoints: 0, rewardSkipped: 'DAILY_CAP' } }
          : { body: page([QUEUED]) },
      );
      const { container } = mount(<ReviewsTab />);
      await flush();
      click(byText(container, 'button', 'Hiện lại'));
      await flush();
      answerConfirm(true);
      await flush();
      expect(container.querySelector('[role="status"]')?.textContent).toContain('đủ số đánh giá được cộng điểm trong ngày');

      mounted.forEach((m) => m.unmount());
      mounted = [];
      stub((url) => (url.includes('/visibility') ? { body: { ok: true, isVisible: true } } : { body: page([{ ...QUEUED, photoQueuedAt: null }]) }));
      const plain = mount(<ReviewsTab />);
      await flush();
      click(byText(plain.container, 'button', 'Hiện lại'));
      await flush();
      answerConfirm(true);
      await flush();
      expect(plain.container.querySelector('[role="status"]')).toBeNull();
    });
  });

  it('đánh giá đã thưởng lúc duyệt: huy hiệu số điểm', async () => {
    stub(() => ({ body: page([{ ...REVIEW, approvedAt: '2026-11-18T03:00:00.000Z', photoRewardPoints: 100 }]) }));
    const { container } = mount(<ReviewsTab />);
    await flush();
    expect(container.textContent).toContain('Đã cộng +100 điểm');
  });
});

describe('SubscriptionsTab', () => {
  it('liệt kê gói định kỳ: khách, sản phẩm × số lượng, chu kỳ, lần giao kế tiếp, trạng thái; chỉ xem', async () => {
    const calls = stub(() => ({ body: page([SUB, { ...SUB, id: 's2', status: 'PAUSED' }, { ...SUB, id: 's3', status: 'CANCELLED', lastOrderId: null }]) }));
    const { container } = mount(<SubscriptionsTab />);
    await flush();
    expect(calls[0]!.url).toContain('/admin/subscriptions?page=1&limit=20');
    const t = container.textContent ?? '';
    expect(t).toContain('Nguyễn An · 0900000001');
    expect(t).toContain('Nước rửa chén Lá Sả · Chai 500ml (NRC-500) × 2');
    expect(t).toContain('4 tuần/lần');
    expect(t).toContain('Đang chạy');
    expect(t).toContain('Tạm dừng');
    expect(t).toContain('Đã huỷ');
    expect(container.querySelectorAll('article button')).toHaveLength(0);
    // Ngoài hàng lọc chỉ còn nút thử lại của dòng tiền định kỳ (đường đó mặc định lỗi).
    expect(Array.from(container.querySelectorAll('button:not([role="tab"])'), (b) => b.textContent)).toEqual(['Thử lại']);
  });

  it('lọc theo trạng thái gửi status=PAUSED', async () => {
    const calls = stub(() => ({ body: page([SUB]) }));
    const { container } = mount(<SubscriptionsTab />);
    await flush();
    click(byText(container, 'button[role="tab"]', 'Tạm dừng'));
    await flush();
    expect(calls.at(-1)!.url).toContain('status=PAUSED');
  });

  it('rỗng và lỗi', async () => {
    stub(() => ({ body: page([]) }));
    const a = mount(<SubscriptionsTab />);
    await flush();
    expect(a.container.textContent).toMatch(/chưa có gói định kỳ nào/i);

    stub(() => ({ status: 500, body: { message: 'Lỗi máy chủ' } }));
    const b = mount(<SubscriptionsTab />);
    await flush();
    expect(byText(b.container, '[role="alert"]', 'Lỗi máy chủ')).not.toBeNull();
  });
});

describe('SubscriptionsTab — lý do tạm dừng (W142A)', () => {
  const paused = (id: string, pausedReason?: string | null) => ({ ...SUB, id, status: 'PAUSED', ...(pausedReason === undefined ? {} : { pausedReason }) });
  const rows = (container: HTMLElement) => Array.from(container.querySelectorAll('article'));
  const badgeOf = (row: Element, label: string) => Array.from(row.querySelectorAll('span')).find((s) => s.textContent === label);

  it.each([
    ['customer', 'Khách tự dừng'],
    ['insufficient_wallet', 'Ví không đủ số dư'],
    ['invalid_address', 'Địa chỉ lỗi'],
    ['inactive_product', 'Ngừng bán'],
    ['cod_limit', 'Vượt hạn mức COD'],
    ['partner_goods', 'Hàng đối tác'],
  ])('gói PAUSED lý do %s hiện chữ "%s" trên dòng, cạnh trạng thái', async (code, label) => {
    stub(() => ({ body: page([paused('s2', code)]) }));
    const { container } = mount(<SubscriptionsTab />);
    await flush();
    const row = rows(container)[0]!;
    expect(badgeOf(row, 'Tạm dừng')).toBeTruthy();
    expect(badgeOf(row, label)).toBeTruthy();
  });

  it('hệ thống tự dừng thì chữ đỏ kèm chú thích, khách tự dừng thì trung tính', async () => {
    stub(() => ({ body: page([paused('s2', 'insufficient_wallet'), paused('s3', 'customer')]) }));
    const { container } = mount(<SubscriptionsTab />);
    await flush();
    const [system, customer] = rows(container);
    const systemBadge = badgeOf(system!, 'Ví không đủ số dư')!;
    expect(systemBadge.className).toContain('text-danger-fg');
    expect(systemBadge.getAttribute('title')).toBe('Hệ thống tự tạm dừng gói này');
    const customerBadge = badgeOf(customer!, 'Khách tự dừng')!;
    expect(customerBadge.className).not.toContain('danger');
    expect(customerBadge.hasAttribute('title')).toBe(false);
  });

  it.each([[null], [undefined], [''], ['mã_lạ_của_api_mới'], ['constructor']])('lý do %p: "Chưa rõ lý do", không lộ mã thô, không đoán', async (reason) => {
    stub(() => ({ body: page([paused('s2', reason as string | null | undefined)]) }));
    const { container } = mount(<SubscriptionsTab />);
    await flush();
    const row = rows(container)[0]!;
    const badge = badgeOf(row, 'Chưa rõ lý do')!;
    expect(badge).toBeTruthy();
    expect(badge.className).not.toContain('danger');
    if (reason) expect(row.textContent).not.toContain(reason);
  });

  it('gói không PAUSED không hiện huy hiệu lý do dù dữ liệu còn sót mã', async () => {
    stub(() => ({
      body: page([
        { ...SUB, id: 's1', status: 'ACTIVE', pausedReason: 'customer' },
        { ...SUB, id: 's3', status: 'CANCELLED', pausedReason: 'cod_limit' },
      ]),
    }));
    const { container } = mount(<SubscriptionsTab />);
    await flush();
    expect(rows(container)).toHaveLength(2);
    const text = rows(container).map((r) => r.textContent).join(' ');
    for (const label of ['Khách tự dừng', 'Vượt hạn mức COD', 'Chưa rõ lý do']) expect(text).not.toContain(label);
  });

  it('nhãn viết theo giọng nhân viên, không xưng "Bạn" như chữ gửi khách', async () => {
    stub(() => ({ body: page(['customer', 'inactive_product', 'invalid_address', 'partner_goods', 'insufficient_wallet', 'cod_limit'].map((c, i) => paused(`s${i}`, c))) }));
    const { container } = mount(<SubscriptionsTab />);
    await flush();
    expect(rows(container)).toHaveLength(6);
    expect(container.textContent).not.toMatch(/Bạn|Bấm /);
  });
});

describe('SubscriptionsTab — lọc theo lý do tạm dừng (W144)', () => {
  const REASON_ROW = 'select[aria-label="Lọc gói định kỳ theo lý do tạm dừng"]';
  const reasonSelect = (container: HTMLElement) => container.querySelector<HTMLSelectElement>(REASON_ROW)!;
  const pickReason = (container: HTMLElement, label: string) => {
    const select = reasonSelect(container);
    selectValue(select, Array.from(select.options).find((o) => o.textContent === label)!.value);
  };
  const statusChip = (container: HTMLElement, label: string) => byText(container, 'button[role="tab"]', label);
  const query = (calls: { url: string }[]) => new URL(calls.at(-1)!.url, 'http://localhost').searchParams;
  const pageOf = (url: string) => Number(new URL(url, 'http://localhost').searchParams.get('page') ?? 1);
  const mountPaused = async () => {
    const m = mount(<SubscriptionsTab />);
    await flush();
    click(statusChip(m.container, 'Tạm dừng'));
    await flush();
    return m.container;
  };

  it('ô lý do chỉ có khi chọn "Tạm dừng": đủ 8 lựa chọn, đang ở "Mọi lý do" và chưa gửi pausedReason', async () => {
    const calls = stub(() => ({ body: page([SUB]) }));
    const { container } = mount(<SubscriptionsTab />);
    await flush();
    expect(container.querySelector(REASON_ROW)).toBeNull();
    click(statusChip(container, 'Tạm dừng'));
    await flush();
    expect(Array.from(reasonSelect(container).options, (o) => o.textContent)).toEqual([
      'Mọi lý do',
      'Hệ thống tự dừng',
      'Khách tự dừng',
      'Ngừng bán',
      'Địa chỉ lỗi',
      'Hàng đối tác',
      'Ví không đủ số dư',
      'Vượt hạn mức COD',
    ]);
    expect(reasonSelect(container).value).toBe('');
    expect(query(calls).get('status')).toBe('PAUSED');
    expect(query(calls).has('pausedReason')).toBe(false);
  });

  it.each([
    ['Ví không đủ số dư', 'insufficient_wallet'],
    ['Địa chỉ lỗi', 'invalid_address'],
    ['Ngừng bán', 'inactive_product'],
    ['Vượt hạn mức COD', 'cod_limit'],
    ['Hàng đối tác', 'partner_goods'],
    ['Khách tự dừng', 'customer'],
    ['Hệ thống tự dừng', 'system'],
  ])('chọn "%s" gửi pausedReason=%s cùng status=PAUSED', async (label, code) => {
    const calls = stub(() => ({ body: page([SUB]) }));
    const container = await mountPaused();
    pickReason(container, label);
    await flush();
    const q = query(calls);
    expect(q.get('pausedReason')).toBe(code);
    expect(q.get('status')).toBe('PAUSED');
    expect(q.get('page')).toBe('1');
    expect(reasonSelect(container).value).toBe(code);
  });

  it('"Mọi lý do" bỏ lọc lý do', async () => {
    const calls = stub(() => ({ body: page([SUB]) }));
    const container = await mountPaused();
    pickReason(container, 'Ví không đủ số dư');
    await flush();
    expect(query(calls).get('pausedReason')).toBe('insufficient_wallet');
    pickReason(container, 'Mọi lý do');
    await flush();
    expect(query(calls).has('pausedReason')).toBe(false);
    expect(query(calls).get('status')).toBe('PAUSED');
  });

  it('sang Đang chạy, Đã huỷ hoặc Tất cả: ẩn ô lý do và bỏ lọc lý do; về Tạm dừng không dính lọc cũ', async () => {
    const calls = stub(() => ({ body: page([SUB]) }));
    const container = await mountPaused();
    for (const [target, status] of [['Đang chạy', 'ACTIVE'], ['Đã huỷ', 'CANCELLED'], ['Tất cả', null]] as const) {
      pickReason(container, 'Địa chỉ lỗi');
      await flush();
      expect(query(calls).get('pausedReason')).toBe('invalid_address');
      click(statusChip(container, target));
      await flush();
      expect(container.querySelector(REASON_ROW)).toBeNull();
      expect(query(calls).get('status')).toBe(status);
      expect(query(calls).has('pausedReason')).toBe(false);
      click(statusChip(container, 'Tạm dừng'));
      await flush();
      expect(reasonSelect(container).value).toBe('');
      expect(query(calls).has('pausedReason')).toBe(false);
    }
  });

  it('đổi lý do khi đang ở trang 2 thì về trang 1', async () => {
    const calls = stub((url) => ({ body: page([SUB], 45, pageOf(url)) }));
    const container = await mountPaused();
    click(byText(container, 'button', 'Sau'));
    await flush();
    expect(query(calls).get('page')).toBe('2');
    pickReason(container, 'Hệ thống tự dừng');
    await flush();
    expect(query(calls).get('page')).toBe('1');
    expect(query(calls).get('pausedReason')).toBe('system');
  });

  it('lọc ra rỗng: báo chưa có gói khớp bộ lọc, ô lý do vẫn còn để đổi lọc', async () => {
    stub((url) => ({ body: page(url.includes('pausedReason=cod_limit') ? [] : [SUB]) }));
    const container = await mountPaused();
    pickReason(container, 'Vượt hạn mức COD');
    await flush();
    expect(container.textContent).toMatch(/chưa có gói định kỳ nào khớp bộ lọc/i);
    expect(container.querySelector(REASON_ROW)).not.toBeNull();
  });
});

// D7-27: hai tab không có tiêu đề nên người dùng bàn phím/đọc màn hình không biết mình đang ở tab nào.
describe('Tiêu đề tab (D7-27)', () => {
  it('tab Đánh giá có h2 "Đánh giá"', async () => {
    stub(() => ({ body: { data: [], meta: { page: 1, limit: 20, total: 0 } } }));
    const { container } = mount(<ReviewsTab />);
    await flush();
    expect(Array.from(container.querySelectorAll('h2')).map((h) => h.textContent)).toEqual(['Đánh giá']);
  });

  it('tab Gói định kỳ có h2 "Gói định kỳ"', async () => {
    stub(() => ({ body: { data: [], meta: { page: 1, limit: 20, total: 0 } } }));
    const { container } = mount(<SubscriptionsTab />);
    await flush();
    expect(Array.from(container.querySelectorAll('h2')).map((h) => h.textContent)).toEqual(['Gói định kỳ']);
  });
});

describe('SubscriptionsTab: dải MRR', () => {
  const REPORT = {
    generatedAt: '2026-12-18T03:00:00.000Z',
    totalMrr: 5_250_000,
    totalActive: 41,
    rows: [
      { group: 'refill', active: 30, paused: 2, mrr: 3_600_000, new30d: 4, cancelled30d: 1 },
      { group: 'food', active: 8, paused: 0, mrr: 1_100_000, new30d: 3, cancelled30d: 0 },
      { group: 'flower', active: 3, paused: 1, mrr: 550_000, new30d: 2, cancelled30d: 1 },
    ],
  };
  const strip = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="subscriptions-mrr"]');
  const tile = (c: HTMLElement, group: string) => c.querySelector<HTMLElement>(`[data-group="${group}"]`)?.textContent ?? '';

  it('một dòng ở đầu tab: tổng tiền định kỳ và số gói; bấm mới ra số theo Refill / Thực phẩm / Hoa', async () => {
    mrrReply = { body: REPORT };
    stub(() => ({ body: page([SUB]) }));
    const { container } = mount(<SubscriptionsTab />);
    await flush();
    const s = strip(container)!;
    expect(s.textContent).toBe('Tiền định kỳ mỗi tháng5.250.000đ · 41 gói đang chạy');
    expect(container.querySelector('h2')!.nextElementSibling).toBe(s);
    expect(s.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[data-group]')).toBeNull();
    click(s);
    expect(s.getAttribute('aria-expanded')).toBe('true');
    expect(Array.from(container.querySelectorAll('[data-group]'), (li) => li.getAttribute('data-group'))).toEqual(['refill', 'food', 'flower']);
    expect(tile(container, 'refill')).toBe('Refill3.600.000đ30 đang chạy · 30 ngày: mới 4, huỷ 1');
    expect(tile(container, 'food')).toBe('Thực phẩm1.100.000đ8 đang chạy · 30 ngày: mới 3, huỷ 0');
    expect(tile(container, 'flower')).toBe('Hoa550.000đ3 đang chạy · 30 ngày: mới 2, huỷ 1');
  });

  it('nhóm không có trong báo cáo (toàn 0) thì bỏ dòng', async () => {
    mrrReply = { body: { ...REPORT, rows: [REPORT.rows[0]] } };
    stub(() => ({ body: page([SUB]) }));
    const { container } = mount(<SubscriptionsTab />);
    await flush();
    click(strip(container));
    expect(Array.from(container.querySelectorAll('[data-group]'), (li) => li.getAttribute('data-group'))).toEqual(['refill']);
  });

  it('tải MRR lỗi: báo role=alert kèm "Thử lại", không tưởng là 0đ; danh sách vẫn hiện; thử lại được thì hiện số', async () => {
    mrrReply = { status: 500, body: { message: 'Lỗi máy chủ' } };
    stub(() => ({ body: page([SUB]) }));
    const { container } = mount(<SubscriptionsTab />);
    await flush();
    expect(strip(container)).toBeNull();
    const alert = container.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('Không tải được tiền định kỳ.');
    expect(container.textContent).not.toContain('0đ');
    expect(container.textContent).toContain('Nguyễn An · 0900000001');
    mrrReply = { body: REPORT };
    click(byText(alert, 'button', 'Thử lại'));
    await flush();
    expect(strip(container)!.textContent).toContain('5.250.000đ');
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('máy chủ trả sai dạng (API cũ): ẩn dải', async () => {
    mrrReply = { body: { rows: 'x' } };
    stub(() => ({ body: page([SUB]) }));
    const { container } = mount(<SubscriptionsTab />);
    await flush();
    expect(strip(container)).toBeNull();
  });

  it('danh sách lỗi thì dải vẫn hiện, và ngược lại không chặn nhau', async () => {
    mrrReply = { body: REPORT };
    stub(() => ({ status: 500, body: { message: 'Lỗi máy chủ' } }));
    const { container } = mount(<SubscriptionsTab />);
    await flush();
    expect(strip(container)).not.toBeNull();
    expect(container.querySelector('[role="alert"]')!.textContent).toContain('Lỗi máy chủ');
  });

  it('gọi đúng đường /admin/subscriptions/mrr một lần, đổi bộ lọc không gọi lại', async () => {
    mrrReply = { body: REPORT };
    stub(() => ({ body: page([SUB]) }));
    const fetchSpy = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const { container } = mount(<SubscriptionsTab />);
    await flush();
    click(byText(container, 'button[role="tab"]', 'Tạm dừng'));
    await flush();
    const mrrCalls = fetchSpy.mock.calls.filter((c) => String(c[0]).includes('/admin/subscriptions/mrr'));
    expect(mrrCalls).toHaveLength(1);
  });
});
