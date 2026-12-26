// @vitest-environment jsdom
import { act, type ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminToastProvider } from '@/components/admin/admin-toast';
import { unnamedControls } from '@/test-utils/a11y';
import { answerConfirm, click, confirmDialog, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

const api = vi.hoisted(() => ({
  listFaqs: vi.fn(),
  createFaq: vi.fn(),
  listQuickReplies: vi.fn(),
  createQuickReply: vi.fn(),
  listAcademyCourses: vi.fn(),
  createAcademyCourse: vi.fn(),
}));
vi.mock('@/lib/admin-client', async (orig) => ({ ...(await orig<typeof import('@/lib/admin-client')>()), ...api }));

const cover = vi.hoisted(() => ({ props: null as null | { onChange: (v: string) => void; onBusyChange?: (b: boolean) => void } }));
vi.mock('@/components/brand-owner/brand-image-field', () => ({
  BrandImageField: (props: { onChange: (v: string) => void; onBusyChange?: (b: boolean) => void }) => {
    cover.props = props;
    return null;
  },
}));

import { AcademyTab } from './academy-tab';
import { FaqTab } from './faq-tab';
import { QuickReplyTab } from './quick-reply-tab';

interface Case {
  name: string;
  Tab: ComponentType;
  list: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  heading: string;
  action: string;
  row: Record<string, unknown>;
  rowText: string;
  fill: [string, string][];
  done: string;
  empty: string;
}

const CASES: Case[] = [
  {
    name: 'Câu hỏi thường gặp',
    Tab: FaqTab,
    list: api.listFaqs,
    create: api.createFaq,
    heading: 'Câu hỏi thường gặp',
    action: 'Thêm câu hỏi',
    row: { id: 'f1', category: 'Vận chuyển', question: 'Ship bao lâu?', answer: '2-3 ngày', sortOrder: 2, isActive: true },
    rowText: 'Ship bao lâu?',
    fill: [['input[placeholder="Câu hỏi"]', 'Đổi trả thế nào?'], ['textarea', '7 ngày']],
    done: 'Đã thêm câu hỏi thường gặp!',
    empty: 'Chưa có câu hỏi thường gặp nào. Bấm "Thêm câu hỏi" để thêm câu đầu tiên.',
  },
  {
    name: 'CSKH mẫu tin nhanh',
    Tab: QuickReplyTab,
    list: api.listQuickReplies,
    create: api.createQuickReply,
    heading: 'Mẫu tin nhanh',
    action: 'Thêm mẫu tin',
    row: { id: 'q1', category: null, title: 'Hỏi phí ship', content: 'Phí ship 25k', keywords: ['ship'], isGreeting: false, sortOrder: 1, isActive: true },
    rowText: 'Hỏi phí ship',
    fill: [['input[placeholder="Tên nội bộ"]', 'Chào'], ['textarea', 'Xin chào']],
    done: 'Đã thêm mẫu tin nhanh!',
    empty: 'Chưa có mẫu tin nhanh nào. Bấm "Thêm mẫu tin" để thêm mẫu đầu tiên.',
  },
  {
    name: 'Học viện CTV',
    Tab: AcademyTab,
    list: api.listAcademyCourses,
    create: api.createAcademyCourse,
    heading: 'Khoá học',
    action: 'Tạo khoá học',
    row: { id: 'c1', title: 'Bán hàng 101', description: null, coverUrl: null, sortOrder: 1, isPublished: false, lessons: [] },
    rowText: 'Bán hàng 101',
    fill: [['input[placeholder="Tiêu đề khoá học"]', 'Khoá mới']],
    done: 'Đã tạo khoá học!',
    empty: 'Chưa có khoá học nào. Bấm "Tạo khoá học" để tạo khoá đầu tiên.',
  },
];

let mounted: Rendered[] = [];
beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  document.body.innerHTML = '';
  document.body.style.overflow = '';
});

const drawer = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement;
const pressClose = async () => {
  click(drawer()!.querySelector('button[aria-label="Đóng"]'));
  await flush(1);
};
const answer = async (accept: boolean) => {
  answerConfirm(accept);
  await flush(1);
};

describe.each(CASES)('tab $name: danh sách trước, biểu mẫu sau nút', (c) => {
  const mount = async (rows: unknown[] = [c.row]) => {
    c.list.mockResolvedValue(rows);
    const r = render(
      <AdminToastProvider>
        <c.Tab />
      </AdminToastProvider>,
    );
    mounted.push(r);
    await flush();
    return r.container;
  };
  const open = (container: HTMLElement) => {
    click(button(container, c.action));
    return drawer()!;
  };
  const fill = (d: HTMLElement) => c.fill.forEach(([sel, v]) => typeInto(d.querySelector(sel), v));
  const [firstField, firstValue] = c.fill[0]!;
  const valueInDrawer = () => (drawer()!.querySelector(firstField) as HTMLInputElement).value;
  const successToast = () => document.querySelector('[data-admin-toast="success"]')?.textContent ?? null;

  it('mở tab thấy mục đang có, chưa có ô nhập nào; nút Thêm nằm cùng hàng với tiêu đề', async () => {
    const container = await mount();
    expect(container.textContent).toContain(c.rowText);
    expect(container.querySelectorAll('input, textarea, select')).toHaveLength(0);
    expect(drawer()).toBeNull();
    const h2 = container.querySelector('h2')!;
    expect(h2.textContent).toBe(c.heading);
    expect(h2.parentElement!.contains(button(container, c.action))).toBe(true);
    expect(button(container, c.action).className).toContain('min-h-[44px]');
  });

  it('bấm Thêm mở ngăn bên, mọi ô có tên; chưa nhập gì thì đóng thẳng, không hỏi', async () => {
    const container = await mount();
    const d = open(container);
    expect(d.querySelector('h2')!.textContent).toBe(c.action);
    expect(button(d, c.action).disabled).toBe(true);
    expect(unnamedControls(d).filter((x) => /^<(input|select|textarea)/.test(x))).toEqual([]);
    await pressClose();
    expect(confirmDialog()).toBeNull();
    expect(drawer()).toBeNull();
  });

  it('đã nhập mà chưa lưu thì đóng phải hỏi: Tiếp tục sửa giữ chữ, Bỏ thay đổi thì đóng và lần sau mở ra form trống', async () => {
    const container = await mount();
    fill(open(container));
    await pressClose();
    expect(confirmDialog()!.textContent).toContain('Bỏ thay đổi chưa lưu?');
    await answer(false);
    expect(valueInDrawer()).toBe(firstValue);
    await pressClose();
    await answer(true);
    expect(drawer()).toBeNull();
    expect(c.create).not.toHaveBeenCalled();
    open(container);
    expect(valueInDrawer()).toBe('');
  });

  it('lưu được thì ngăn tự đóng, không hỏi, báo thành công và tải lại danh sách', async () => {
    const container = await mount();
    const d = open(container);
    fill(d);
    c.create.mockResolvedValueOnce({});
    const before = c.list.mock.calls.length;
    click(button(d, c.action));
    await flush();
    expect(c.create).toHaveBeenCalledTimes(1);
    expect(drawer()).toBeNull();
    expect(confirmDialog()).toBeNull();
    expect(successToast()).toBe(c.done);
    expect(c.list.mock.calls.length).toBeGreaterThan(before);
  });

  it('lưu lỗi thì ngăn còn mở, chữ còn nguyên, lỗi đứng cạnh nút', async () => {
    const container = await mount();
    const d = open(container);
    fill(d);
    c.create.mockRejectedValueOnce(new Error('Trùng nội dung'));
    click(button(d, c.action));
    await flush();
    expect(drawer()!.querySelector('[data-drawer-footer] [role="alert"]')!.textContent).toBe('Trùng nội dung');
    expect(valueInDrawer()).toBe(firstValue);
  });

  it('đang lưu thì chưa đóng được ngăn, ô nhập khoá, nút gửi giữ focus và không gửi lần hai; lưu lỗi thì lỗi hiện ra', async () => {
    const container = await mount();
    let fail!: (e: Error) => void;
    c.create.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    const d = open(container);
    fill(d);
    const submit = button(d, c.action);
    submit.focus();
    click(submit);
    await flush(1);
    await pressClose();
    expect(confirmDialog()).toBeNull();
    expect(drawer()).not.toBeNull();
    expect(d.querySelector(firstField)!.matches(':disabled')).toBe(true);
    expect(submit.getAttribute('aria-disabled')).toBe('true');
    expect(submit.disabled).toBe(false);
    click(submit);
    await flush(1);
    expect(c.create).toHaveBeenCalledTimes(1);
    fail(new Error('Mất mạng giữa chừng'));
    await flush();
    expect(drawer()!.querySelector('[data-drawer-footer] [role="alert"]')!.textContent).toBe('Mất mạng giữa chừng');
    expect(document.activeElement).toBe(submit);
    await pressClose();
    expect(confirmDialog()).not.toBeNull();
  });

  it('chưa có mục nào thì câu trống chỉ đúng nút cần bấm', async () => {
    const container = await mount([]);
    expect(container.textContent).toContain(c.empty);
  });

  it('đang tải danh sách thì có khung chờ, không để trống', async () => {
    c.list.mockReturnValue(new Promise(() => {}));
    const r = render(<c.Tab />);
    mounted.push(r);
    await flush(1);
    expect(r.container.querySelector('[data-skeleton="list"]')).not.toBeNull();
  });
});

describe('Học viện CTV: ảnh bìa đang tải lên', () => {
  it('khoá nút tạo và hỏi khi đóng tới lúc ảnh xong; chữ gõ trong lúc chờ không mất', async () => {
    api.listAcademyCourses.mockResolvedValue([]);
    const r = render(<AcademyTab />);
    mounted.push(r);
    await flush();
    click(button(r.container, 'Tạo khoá học'));
    const upload = cover.props!;
    act(() => upload.onBusyChange!(true));
    await pressClose();
    expect(confirmDialog()).not.toBeNull();
    await answer(false);
    typeInto(drawer()!.querySelector('input[placeholder="Tiêu đề khoá học"]'), 'Khoá có ảnh');
    const submit = button(drawer()!, 'Tạo khoá học');
    expect(submit.disabled).toBe(true);
    act(() => {
      upload.onChange('https://cdn.test/a.jpg');
      upload.onBusyChange!(false);
    });
    expect(submit.disabled).toBe(false);
    api.createAcademyCourse.mockResolvedValueOnce({});
    click(submit);
    await flush();
    expect(api.createAcademyCourse).toHaveBeenCalledWith({ title: 'Khoá có ảnh', description: undefined, coverUrl: 'https://cdn.test/a.jpg', sortOrder: 0 });
  });
});
