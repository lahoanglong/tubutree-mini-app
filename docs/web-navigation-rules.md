# Quy tắc quay lại trên web

Bám cơ chế đang có (nút lùi nổi, `BackLink`, `PageHeader`), chỉ bỏ chỗ trùng. `apps/web/src/app/nav-rules.spec.ts` chặn hai lỗi hay gặp nhất.

## Quy tắc
1. **Điện thoại (dưới md):** chỉ có nút lùi nổi của trang (`components/mini/back-button.tsx`, như Mini App). `BackLink` và chevron của `PageHeader` đều ẩn dưới md. Màn con đổi trạng thái trong trang (nút `onClick`) là ngoại lệ riêng, xem mục dưới.
2. **Máy tính (từ md):** mỗi trang đúng MỘT lối lùi nhìn thấy được.
   - Trang cấp 2 trở lên dùng `BackLink` có `crumbs` ("Trang chủ › Mục › Trang này"). Trong trường hợp này nhãn `children` ("← ...") KHÔNG được vẽ; nó chỉ còn là chữ dự phòng cho người sửa mã.
   - Trang không có `crumbs` dùng `BackLink` trần: link chữ "← Trang trước" một cấp.
3. **`PageHeader` của trang đã có `BackLink`:** truyền `parentHref`, KHÔNG truyền `backHref`. `parentHref` chỉ đặt `data-back-href` (để nút lùi nổi biết trang cha), không vẽ chevron. `backHref` vẽ thêm chevron nên ở máy tính trang có hai lối lùi.
4. **Chevron tự vẽ:** không dùng `ChevronLeft` để làm lối lùi trang. Chỉ các file trong danh sách cho phép của spec được import nó (nút trượt, phân trang, thư viện ảnh, lightbox, nút lùi trạng thái trong trang...). File mới cần `ChevronLeft` hợp lệ thì thêm vào danh sách trong spec kèm lý do.
5. **"← Trang trước"** chỉ dành cho phân trang, không dùng làm lối lùi trang.
6. Không đổi `nav-depth.ts` và `back-button.tsx` khi sửa các quy tắc trên: nút lùi nổi dựa vào hợp đồng `data-back-href` và `data-back-link`.

## Ngoại lệ: nút lùi trạng thái trong trang
`/cong-dong/su-kien` và `storefront-section-detail` có nút lùi `onClick` đóng màn con. Nút đó đổi trạng thái chứ không đi link nên không thay bằng `BackLink` được; nó nằm trong danh sách cho phép ChevronLeft. Việc gộp với nút lùi nổi trên điện thoại được xử lý riêng, không thuộc spec này.

## Ngoại lệ: dải Mua xoay vòng
`/san-pham?filter=subscription` (`components/catalog/browse-view.tsx`) thuộc Ưu đãi nhưng nằm trên trang gốc `/san-pham`, nên không có nút lùi nổi. Lối "Về Ưu đãi" nằm ngay trong dải quyền lợi ở mọi cỡ màn hình, điện thoại chỉ hiện chevron. `BackLink` không vẽ được dạng này nên file được import `ChevronLeft`. Trang vẫn chỉ có một lối lùi.

## Spec chặn (`apps/web/src/app/nav-rules.spec.ts`)
- Đỏ khi một file vừa có `<BackLink ... crumbs=...>` vừa có `<PageHeader ... backHref=...>`.
- Đỏ khi một file ngoài danh sách cho phép import `ChevronLeft`.
