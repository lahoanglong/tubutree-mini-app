// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { newTestClient } from '@/test-utils/render-hook';
import { unlabeledFields, unnamedControls } from '@/test-utils/a11y';

const mocks = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn(), submit: vi.fn(), publish: vi.fn(), unpublish: vi.fn(), bulk: vi.fn(), create: vi.fn(), presign: vi.fn() }));
vi.mock('./clips-api', () => ({
  listAdminClips: mocks.list,
  updateClip: mocks.update,
  submitClip: mocks.submit,
  publishClip: mocks.publish,
  unpublishClip: mocks.unpublish,
  bulkScheduleClips: mocks.bulk,
  createClip: mocks.create,
  presignClip: mocks.presign,
}));
vi.mock('./product-picker', () => ({
  ProductPicker: ({ onChange, label }: { onChange: (v: { id: string; label: string } | null) => void; label: string }) => (
    <button type="button" onClick={() => onChange({ id: 'p9', label: 'Nước rửa rau' })}>{`Chọn: ${label}`}</button>
  ),
}));

import { ClipsCard } from './clips-card';

const clip = (id: string, over: Record<string, unknown> = {}) => ({
  id, mp4Url: `https://video.test/${id}.mp4`, posterUrl: `https://video.test/${id}.jpg`, durationSec: 35, title: `Mẹo ${id}`, caption: 'Rửa rau bằng nước vo gạo.',
  status: 'DRAFT', scheduledAt: null, publishedAt: null, warnAck: [], productIds: ['p1'], indexable: false, updatedAt: '2026-12-01T03:00:00.000Z',
  products: [{ id: 'p1', name: 'Nước rửa rau củ', slug: 'nuoc-rua-rau', onSale: true }], ...over,
});

let mounted: Rendered | null = null;
const q = (sel: string) => mounted!.container.querySelector<HTMLElement>(sel);
const btn = (text: string | RegExp) => byText(mounted!.container, 'button', text);
const mount = () => (mounted = render(<ClipsCard />, newTestClient()));

beforeEach(() => {
  Object.values(mocks).forEach((m) => m.mockReset());
  mocks.list.mockResolvedValue([clip('a'), clip('b', { status: 'PUBLISHED', indexable: false, publishedAt: '2026-12-01T03:00:00.000Z' })]);
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('ClipsCard (admin Video)', () => {
  it('liệt kê video kèm trạng thái, sản phẩm gắn kèm; lọc trạng thái gọi lại danh sách với đúng bộ lọc', async () => {
    mount();
    await flush();
    expect(mounted!.container.textContent).toContain('Mẹo a');
    expect(mounted!.container.textContent).toContain('Nước rửa rau củ');
    expect(mounted!.container.textContent).toContain('Nháp');
    expect(mounted!.container.textContent).toContain('Đang đăng');
    expect(mounted!.container.textContent).toContain('chưa đủ chữ để Google lập chỉ mục');
    expect(mocks.list).toHaveBeenLastCalledWith(undefined);
    click(btn('Chờ duyệt'));
    await flush();
    expect(mocks.list).toHaveBeenLastCalledWith('IN_REVIEW');
  });

  it('chọn video nháp thì hiện khối hẹn giờ hàng loạt; gửi ngày và số video mỗi ngày, hiện cả video bị từ chối kèm lý do', async () => {
    mocks.bulk.mockResolvedValue({ scheduled: [{ id: 'a', scheduledAt: '2026-12-02T12:00:00.000Z' }], failed: [{ id: 'z', reason: 'Chưa gắn sản phẩm' }] });
    mount();
    await flush();
    expect(q('[role="group"][aria-label="Hẹn giờ đăng hàng loạt"]')).toBeNull();
    click(q('input[aria-label^="Chọn để hẹn giờ"]'));
    expect(q('[role="group"][aria-label="Hẹn giờ đăng hàng loạt"]')).not.toBeNull();
    typeInto(q('input[type="date"]'), '2026-12-05');
    typeInto(q('select'), '2');
    click(btn('Hẹn giờ đăng'));
    await flush();
    expect(mocks.bulk).toHaveBeenCalledWith(['a'], '2026-12-05', 2);
    expect(mounted!.container.textContent).toContain('Đã hẹn giờ 1 video.');
    expect(mounted!.container.textContent).toContain('z: Chưa gắn sản phẩm');
  });

  it('video đã đăng không có ô chọn hẹn giờ (chỉ nháp và chờ duyệt)', async () => {
    mount();
    await flush();
    expect(mounted!.container.querySelectorAll('input[aria-label^="Chọn để hẹn giờ"]')).toHaveLength(1);
  });

  it('sửa video: chữ CHẶN hiện câu bị chặn và khoá nút đăng; sửa sạch thì đăng được, máy chủ nhận chữ đã lưu trước', async () => {
    mocks.update.mockResolvedValue(clip('a'));
    mocks.publish.mockImplementation(async () => clip('a', { status: 'PUBLISHED', publishedAt: '2026-12-01T04:00:00.000Z' }));
    mount();
    await flush();
    click(btn('Sửa'));
    typeInto(q('textarea'), 'Nước rửa rau này chữa bệnh đường ruột nhanh chóng.');
    expect(mounted!.container.textContent).toContain('Chưa đăng được');
    expect((btn('Đăng') as HTMLButtonElement).disabled).toBe(true);

    typeInto(q('textarea'), 'Rửa rau bằng nước vo gạo, xả lại nhiều lần.');
    expect(mounted!.container.textContent).not.toContain('Chưa đăng được');
    expect((btn('Đăng') as HTMLButtonElement).disabled).toBe(false);
    click(btn('Đăng'));
    await flush();
    expect(mocks.update).toHaveBeenCalledWith('a', { title: 'Mẹo a', caption: 'Rửa rau bằng nước vo gạo, xả lại nhiều lần.', productIds: ['p1'] });
    expect(mocks.publish).toHaveBeenCalledWith('a', { warnAck: [], scheduledAt: undefined });
    expect(mounted!.container.textContent).toContain('Đã đăng.');
  });

  it('chữ CẢNH BÁO: phải tick xác nhận mới đăng được, đăng gửi đúng chữ đã xác nhận', async () => {
    mocks.update.mockResolvedValue(clip('a'));
    mocks.publish.mockResolvedValue(clip('a', { status: 'PUBLISHED' }));
    mount();
    await flush();
    click(btn('Sửa'));
    typeInto(q('textarea'), 'Nước rửa rau an toàn cho cả nhà.');
    const box = q('input[type="checkbox"]') as HTMLInputElement;
    expect(box).not.toBeNull();
    expect((btn('Đăng') as HTMLButtonElement).disabled).toBe(true);
    click(box);
    expect((btn('Đăng') as HTMLButtonElement).disabled).toBe(false);
    click(btn('Đăng'));
    await flush();
    expect(mocks.publish).toHaveBeenCalledWith('a', { warnAck: ['an toàn'], scheduledAt: undefined });
  });

  it('không có sản phẩm gắn kèm thì không đăng được; thêm sản phẩm từ ô chọn thì đăng được; gỡ về nháp có nút riêng cho video đang đăng', async () => {
    mocks.list.mockResolvedValue([clip('a', { productIds: [], products: [] })]);
    mount();
    await flush();
    click(btn('Sửa'));
    expect((btn('Đăng') as HTMLButtonElement).disabled).toBe(true);
    click(btn('Chọn: Thêm sản phẩm'));
    expect(mounted!.container.textContent).toContain('Nước rửa rau');
    expect((btn('Đăng') as HTMLButtonElement).disabled).toBe(false);
    expect(btn('Gỡ về nháp')).toBeNull();
  });

  it('lỗi từ máy chủ khi đăng hiện nguyên lời báo, không làm mất chữ đang sửa', async () => {
    mocks.publish.mockRejectedValue(Object.assign(new Error('Còn chữ cần xác nhận: an toàn'), { status: 400 }));
    mount();
    await flush();
    click(btn('Sửa'));
    click(btn('Đăng'));
    await flush();
    expect(q('[role="alert"]')).not.toBeNull();
    expect((q('input[maxlength="120"]') as HTMLInputElement).value).toBe('Mẹo a');
  });

  it('không có nút hay ô nhập nào thiếu tên (a11y)', async () => {
    mount();
    await flush();
    expect(unnamedControls(mounted!.container)).toEqual([]);
    expect(unlabeledFields(mounted!.container)).toEqual([]);
    click(btn('Sửa'));
    expect(unnamedControls(mounted!.container)).toEqual([]);
    expect(unlabeledFields(mounted!.container)).toEqual([]);
  });
});
