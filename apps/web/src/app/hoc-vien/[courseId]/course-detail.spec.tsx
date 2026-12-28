// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AcademyCourseDetail } from '@tubutree/app-core/api/academy';
import { ApiError } from '@/lib/client-api';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { iconOnlyControlProblems, smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// Chép ý academy.spec.tsx (Mini App), phần chi tiết: khoá theo id trên URL, bài đánh số, video mở tab mới, bài viết giữ xuống dòng,
// nút đã học/chưa học, đánh dấu gửi đúng bài rồi tải lại khoá + danh sách, lỗi, khoá nút khi đang gửi, quay về danh sách, lỗi tải, vùng chạm.

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'u1', role: 'AFFILIATE' } as Record<string, unknown> | null, status: 'authenticated' as string, initialized: true, sessionUnavailable: false, retrySession: vi.fn() },
  get: vi.fn(),
  post: vi.fn(),
  push: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push, replace: vi.fn() }) }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post } }));

import { CourseDetailView } from './course-detail';

const DETAIL = (over: Partial<AcademyCourseDetail> = {}): AcademyCourseDetail => ({
  id: 'c1', title: 'Khoá bán hàng', description: 'Học cách chốt đơn', coverUrl: null, isPublished: true,
  lessons: [
    { id: 'l1', courseId: 'c1', title: 'Giới thiệu', contentType: 'VIDEO', videoUrl: 'https://video.test/1', body: null, sortOrder: 1 },
    { id: 'l2', courseId: 'c1', title: 'Kịch bản chốt đơn', contentType: 'ARTICLE', videoUrl: null, body: 'Bước 1\nBước 2', sortOrder: 2 },
    { id: 'l3', courseId: 'c1', title: 'Tổng kết', contentType: 'ARTICLE', videoUrl: null, body: null, sortOrder: 3 },
  ],
  completedLessonIds: ['l3'],
  ...over,
});

let detail: AcademyCourseDetail;
let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<CourseDetailView courseId="c1" />);
  mounted.push(r);
  await flush(6);
  return r;
};
const buttons = (root: ParentNode, name: string) => Array.from(root.querySelectorAll<HTMLButtonElement>('button')).filter((b) => (b.textContent ?? '').trim() === name);
const calls = (m: ReturnType<typeof vi.fn>, path: string) => m.mock.calls.filter((c) => c[0] === path).length;
const shownAlerts = (root: ParentNode) => Array.from(root.querySelectorAll('[role="alert"]')).map((a) => a.textContent ?? '').filter(Boolean);

beforeEach(() => {
  Object.assign(mocks.auth, { user: { id: 'u1', role: 'AFFILIATE' }, status: 'authenticated', initialized: true, sessionUnavailable: false });
  detail = DETAIL();
  mocks.get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/academy/courses/c1') return detail;
    if (path === '/academy/courses') return [];
    throw new Error(`no mock ${path}`);
  });
  mocks.post.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/hoc-vien/[courseId] — chi tiết khoá học', () => {
  it('khách: cổng đăng nhập mang returnTo của khoá, không tải khoá', async () => {
    mocks.auth.status = 'idle';
    mocks.auth.user = null;
    const { container } = await mount();
    expect(container.textContent).toContain('Đăng nhập để vào Học viện CTV');
    expect(container.querySelector('a[href="/dang-nhap?returnTo=%2Fhoc-vien%2Fc1"]')).not.toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('tải đúng khoá theo id, hiện tên (h2), mô tả và các bài đánh số', async () => {
    const { container } = await mount();
    expect(calls(mocks.get, '/academy/courses/c1')).toBe(1);
    expect(container.querySelector('h2')?.textContent).toBe('Khoá bán hàng');
    expect(container.textContent).toContain('Học cách chốt đơn');
    expect(container.textContent).toContain('1. Giới thiệu');
    expect(container.textContent).toContain('2. Kịch bản chốt đơn');
    expect(container.textContent).toContain('3. Tổng kết');
  });

  it('bài video có liên kết mở tab mới; bài viết giữ xuống dòng; liên kết video không phải http(s) bị bỏ', async () => {
    detail = DETAIL({
      lessons: [
        ...DETAIL().lessons,
        { id: 'l4', courseId: 'c1', title: 'Bài lạ', contentType: 'VIDEO', videoUrl: 'javascript:alert(1)', body: null, sortOrder: 4 },
      ],
    });
    const { container } = await mount();
    const links = Array.from(container.querySelectorAll<HTMLAnchorElement>('a[target="_blank"]'));
    expect(links).toHaveLength(1);
    expect(links[0]!.textContent).toBe('Mở video bài học');
    expect(links[0]!.getAttribute('href')).toBe('https://video.test/1');
    expect(links[0]!.getAttribute('rel')).toContain('noreferrer');
    const body = Array.from(container.querySelectorAll('div,p')).find((e) => e.textContent === 'Bước 1\nBước 2') as HTMLElement;
    expect(body).toBeTruthy();
    expect(body.className).toContain('whitespace-pre-line');
  });

  it('bài đã học: nút "Đã học xong" báo aria-disabled (không disabled thật) và bấm không gọi API; bài chưa học: "Đánh dấu đã học" bấm được', async () => {
    const { container } = await mount();
    const done = buttons(container, 'Đã học xong')[0]!;
    expect(done.getAttribute('aria-disabled')).toBe('true');
    expect(done.disabled).toBe(false);
    click(done);
    await flush(2);
    expect(mocks.post).not.toHaveBeenCalled();
    const todo = buttons(container, 'Đánh dấu đã học');
    expect(todo).toHaveLength(2);
    todo.forEach((b) => {
      expect(b.disabled).toBe(false);
      expect(b.hasAttribute('aria-disabled')).toBe(false);
    });
  });

  it('đánh dấu đã học: POST đúng bài, báo thành công, tải lại khoá và danh sách', async () => {
    const { container } = await mount();
    click(buttons(container, 'Đánh dấu đã học')[0]!);
    await flush(6);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post.mock.calls[0]![0]).toBe('/academy/lessons/l1/complete');
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Đã đánh dấu hoàn thành bài học 🎉');
    expect(calls(mocks.get, '/academy/courses/c1')).toBe(2);
  });

  it('đánh dấu lỗi: hiện lỗi, không báo thành công, không tải lại khoá', async () => {
    mocks.post.mockRejectedValue(new Error('Không có quyền'));
    const { container } = await mount();
    click(buttons(container, 'Đánh dấu đã học')[0]!);
    await flush(6);
    expect(shownAlerts(container).join()).toContain('Không có quyền');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('');
    expect(calls(mocks.get, '/academy/courses/c1')).toBe(1);
  });

  it('đang đánh dấu một bài: không bấm thêm được bài nào khác, không gửi đôi', async () => {
    mocks.post.mockReturnValue(new Promise(() => {}));
    const { container } = await mount();
    const [first, second] = buttons(container, 'Đánh dấu đã học');
    click(first!);
    await flush(2);
    click(first!);
    click(second!);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(second!.disabled).toBe(true);
  });

  it('"Danh sách khoá học" là liên kết về /hoc-vien', async () => {
    const { container } = await mount();
    expect(byText(container, 'a', 'Danh sách khoá học')?.getAttribute('href')).toBe('/hoc-vien');
  });

  it('lỗi tải khoá: báo lỗi, Thử lại tải lại', async () => {
    mocks.get.mockReset().mockRejectedValueOnce(new Error('mất mạng')).mockResolvedValue(DETAIL());
    const { container } = await mount();
    expect(shownAlerts(container).join()).toContain('mất mạng');
    click(byText(container, 'button', 'Thử lại'));
    await flush(6);
    expect(container.textContent).toContain('Khoá bán hàng');
  });

  it('khoá không tồn tại (404): báo không tìm thấy, KHÔNG có Thử lại, nút "Về Học viện" đưa về /hoc-vien (P-T3-475)', async () => {
    mocks.get.mockReset().mockRejectedValue(new ApiError('Not found', 404));
    mocks.push.mockReset();
    const { container } = await mount();
    expect(container.textContent).toContain('Không tìm thấy khoá học này.');
    expect(byText(container, 'button', 'Thử lại')).toBeNull();
    click(byText(container, 'button', 'Về Học viện'));
    expect(mocks.push).toHaveBeenCalledWith('/hoc-vien');
  });

  it('khoá không xem được (403): giải thích Học viện CTV dành cho CTV, lối tới /ctv, không Thử lại', async () => {
    mocks.get.mockReset().mockRejectedValue(new ApiError('Forbidden', 403));
    const { container } = await mount();
    expect(container.textContent).toContain('Học viện CTV dành cho cộng tác viên');
    expect(container.querySelector('a[href="/ctv"]')).not.toBeNull();
    expect(byText(container, 'button', 'Thử lại')).toBeNull();
  });

  it('vùng chạm >= 44px và mọi điều khiển có tên', async () => {
    const { container } = await mount();
    expect(smallTouchTargets(container)).toEqual([]);
    expect(unnamedControls(container)).toEqual([]);
  });
});

describe('/hoc-vien/[courseId] — nhãn truy cập của biểu tượng', () => {
  it('khoá đã tải: nút/liên kết chỉ có biểu tượng đều có aria-label tiếng Việt, biểu tượng trạng thái "Đã học" có nhãn', async () => {
    const { container } = await mount();
    expect(iconOnlyControlProblems(container)).toEqual([]);
    expect(container.querySelector('svg[role="img"]')?.getAttribute('aria-label')).toBe('Đã học');
  });

  it('mọi trạng thái còn lại của trang (đang tải, lỗi, 403, khách, mất phiên) không có nút chỉ-biểu-tượng thiếu nhãn', async () => {
    mocks.get.mockReset().mockRejectedValue(new Error('mạng'));
    expect(iconOnlyControlProblems((await mount()).container)).toEqual([]);
    mocks.get.mockReset().mockRejectedValue(new ApiError('Forbidden', 403));
    expect(iconOnlyControlProblems((await mount()).container)).toEqual([]);
    mocks.get.mockReset().mockReturnValue(new Promise(() => undefined));
    expect(iconOnlyControlProblems((await mount()).container)).toEqual([]);
    Object.assign(mocks.auth, { user: null, status: 'unauthenticated' });
    expect(iconOnlyControlProblems((await mount()).container)).toEqual([]);
    Object.assign(mocks.auth, { sessionUnavailable: true });
    expect(iconOnlyControlProblems((await mount()).container)).toEqual([]);
  });
});

describe('/hoc-vien/[courseId] — như Mini App', () => {
  it('bài đã học: nút "Đã học xong" có dấu tích trước chữ và là nút phụ ZaUI', async () => {
    const { container } = await mount();
    const done = buttons(container, 'Đã học xong')[0]!;
    expect(done.querySelector('svg.lucide-circle-check-big, svg.lucide-check-circle-2, svg.lucide-circle-check')).not.toBeNull();
    expect(done.className).toContain('max-md:bg-forest-50');
  });

  it('link "Mở video bài học" không gạch chân ở điện thoại', async () => {
    const { container } = await mount();
    expect(byText(container, 'a', 'Mở video bài học')!.className).toContain('max-md:no-underline');
  });

  it('"Danh sách khoá học" là BackLink chỉ cho máy tính (điện thoại đã có nút lùi nổi); bài học là thẻ không viền', async () => {
    const { container } = await mount();
    const back = byText(container, 'a', 'Danh sách khoá học')!;
    expect(back.hasAttribute('data-back-link')).toBe(true);
    expect(back.className).toContain('max-md:hidden');
    expect(container.querySelector('section')!.classList.contains('border')).toBe(false);
  });

  it('tên khoá cỡ title-md ở điện thoại', async () => {
    const { container } = await mount();
    const h = Array.from(container.querySelectorAll('h2')).find((x) => x.textContent === 'Khoá bán hàng')!;
    expect(h.className).toContain('max-md:text-[length:var(--type-title-md-size)]');
  });
});

describe('/hoc-vien/[courseId] — khoá đồng bộ chống đánh dấu đúp, nút bận giữ focus', () => {
  // mutationFn chạy sau vài microtask: đếm lời gọi API phải đợi `flush`, nếu không ca "chỉ một lần" đậu suông.
  const twice = async (el: HTMLElement) => {
    act(() => {
      el.click();
      el.click();
    });
    await flush(2);
  };
  const todo = (c: HTMLElement) => buttons(c, 'Đánh dấu đã học');
  const deferred = () => {
    let release!: () => void;
    const promise = new Promise<void>((r) => (release = r));
    return { promise, release };
  };

  it('chạm đúp "Đánh dấu đã học" cùng khung hình chỉ gửi MỘT lần; nút báo aria-busy + aria-disabled, không disabled, giữ focus', async () => {
    mocks.post.mockReturnValue(new Promise(() => {}));
    const { container } = await mount();
    const first = todo(container)[0]!;
    first.focus();
    await twice(first);
    expect(calls(mocks.post, '/academy/lessons/l1/complete')).toBe(1);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(first.getAttribute('aria-busy')).toBe('true');
    expect(first.getAttribute('aria-disabled')).toBe('true');
    expect(first.disabled).toBe(false);
    expect(document.activeElement).toBe(first);
    // Bài khác khoá cứng trong lúc một bài đang gửi (giữ nguyên như Mini App), nhưng không báo busy.
    const second = todo(container)[1]!;
    expect(second.disabled).toBe(true);
    expect(second.hasAttribute('aria-busy')).toBe(false);
  });

  it('hai bài khác nhau cùng khung hình: chỉ bài đầu đi (một bài tại một lúc như Mini App)', async () => {
    mocks.post.mockReturnValue(new Promise(() => {}));
    const { container } = await mount();
    const [a, b] = todo(container);
    act(() => {
      a!.click();
      b!.click();
    });
    await flush(2);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post.mock.calls[0]![0]).toBe('/academy/lessons/l1/complete');
  });

  it('gửi xong nhưng khoá học chưa tải lại: khoá còn giữ (bài chưa hiện "Đã học xong"), tải về thì nhả và báo thành công', async () => {
    const { container } = await mount();
    const gate = deferred();
    const base = mocks.get.getMockImplementation()!;
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/academy/courses/c1') {
        await gate.promise;
        detail = DETAIL({ completedLessonIds: ['l1', 'l3'] });
      }
      return base(path);
    });
    const first = todo(container)[0]!;
    click(first);
    await flush(4);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(first.getAttribute('aria-busy')).toBe('true');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('');
    await twice(first);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    gate.release();
    await flush(6);
    expect(buttons(container, 'Đã học xong')).toHaveLength(2);
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Đã đánh dấu hoàn thành bài học 🎉');
  });

  it('khoá học tải lại xong, bài vừa học thành "Đã học xong": nút đang giữ focus không bị disabled thật (aria-disabled), bấm lại không gọi API', async () => {
    const { container } = await mount();
    const base = mocks.get.getMockImplementation()!;
    const gate = deferred();
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/academy/courses/c1') {
        await gate.promise;
        detail = DETAIL({ completedLessonIds: ['l1', 'l3'] });
      }
      return base(path);
    });
    const first = todo(container)[0]!;
    first.focus();
    click(first);
    await flush(4);
    gate.release();
    await flush(6);
    expect(first.textContent?.trim()).toBe('Đã học xong');
    expect(first.hasAttribute('disabled')).toBe(false);
    expect(first.getAttribute('aria-disabled')).toBe('true');
    expect(first.hasAttribute('aria-busy')).toBe(false);
    expect(document.activeElement).toBe(first);
    await twice(first);
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it('lỗi nhả khoá: lỗi hiện, nút hết báo bận, bấm lại gửi lần hai và lần này thành công', async () => {
    mocks.post.mockRejectedValueOnce(new Error('Không có quyền'));
    const { container } = await mount();
    const first = todo(container)[0]!;
    click(first);
    await flush(6);
    expect(shownAlerts(container).join()).toContain('Không có quyền');
    expect(first.hasAttribute('aria-busy')).toBe(false);
    click(first);
    await flush(6);
    expect(mocks.post).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Đã đánh dấu hoàn thành bài học 🎉');
    expect(shownAlerts(container)).toEqual([]);
  });

  it('vùng báo luôn có trong DOM (trống thì sr-only), đổi chữ trên cùng phần tử', async () => {
    const { container } = await mount();
    const status = container.querySelector('[role="status"]')!;
    const alert = container.querySelector('[role="alert"]')!;
    expect(status.className).toBe('sr-only');
    expect(alert.className).toBe('sr-only');
    click(todo(container)[0]!);
    await flush(6);
    expect(container.querySelector('[role="status"]')).toBe(status);
    expect(status.textContent).toContain('Đã đánh dấu hoàn thành bài học 🎉');
    mocks.post.mockRejectedValue(new Error('Hết phiên'));
    click(todo(container)[0]!);
    await flush(6);
    expect(container.querySelector('[role="alert"]')).toBe(alert);
    expect(alert.textContent).toContain('Hết phiên');
  });
});

describe('/hoc-vien/[courseId]: khoá chưa có bài', () => {
  it('một câu và đúng một lối về danh sách khoá học', async () => {
    detail = DETAIL({ lessons: [], completedLessonIds: [] });
    const { container } = await mount();
    expect(container.textContent).toContain('Khoá học này chưa có bài');
    const back = container.querySelectorAll('a[href="/hoc-vien"]');
    expect(back).toHaveLength(1);
    expect(back[0]!.textContent).toBe('Về danh sách khoá học');
  });
});
