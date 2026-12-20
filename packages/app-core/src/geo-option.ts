/**
 * Pancake trả danh sách tỉnh theo tên cũ (63 tỉnh) nhưng gắn mã của tỉnh mới sau sáp nhập 2025, nên nhiều dòng chung một mã
 * (Bà Rịa-Vũng Tàu, Bình Dương, Hồ Chí Minh cùng "84_VN129"). Mã vẫn là thứ gửi khi đặt đơn; tên khách chọn mới là thứ hiển thị
 * và ghi vào địa chỉ. Vì vậy một dòng được nhận diện bằng cặp (mã, tên), không bằng mã.
 */
export interface GeoOptionLike {
  code: string;
  name: string;
}

/** Khoá duy nhất của một dòng: dùng cho React `key` và để đánh dấu dòng đang chọn. */
export const geoOptionKey = (o: GeoOptionLike): string => `${o.code}|${o.name}`;

/** Dòng đang chọn: khớp cả mã lẫn tên; tên lưu không còn trong danh sách thì lấy dòng đầu cùng mã. */
export function findGeoOption<T extends GeoOptionLike>(
  options: readonly T[],
  code: string,
  name?: string,
): T | undefined {
  if (!code) return undefined;
  return (
    (name ? options.find((o) => o.code === code && o.name === name) : undefined) ??
    options.find((o) => o.code === code)
  );
}
