import { ProductListEditService } from './product-list-edit.service';

// `target` là hàm riêng tư của đường sửa hàng loạt (dán danh sách "slug, mô tả"); gọi thẳng để kiểm chặn số ngày đổi trả.
const svc = new ProductListEditService(null as never, null as never, null as never);
const target = (value: string) =>
  (svc as unknown as { target: (k: string, p: unknown, v: string, c: unknown) => { after?: string; error?: string } }).target('DESCRIPTION', { name: 'Món thử', pancakeId: null }, value, {});

describe('sửa hàng loạt: mô tả hứa đổi trả', () => {
  it('từ chối mô tả ghi đổi trả 15 ngày, nêu số ngày đúng', () => {
    const r = target('Nước lau sàn thơm nhẹ, dùng cho mọi loại sàn. Hỗ trợ đổi trả trong 15 ngày nếu sản phẩm có lỗi.');
    expect(r.error).toContain('15 ngày');
    expect(r.error).toContain('7 ngày');
    expect(r.after).toBeUndefined();
  });

  it('nhận mô tả ghi đúng 7 ngày', () => {
    const v = 'Nước lau sàn thơm nhẹ, dùng cho mọi loại sàn. Hỗ trợ đổi trả trong 7 ngày nếu sản phẩm có lỗi.';
    expect(target(v)).toEqual({ after: v, note: null });
  });
});
