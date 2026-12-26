# Tải hai tệp Shopee để biết vì sao khách huỷ

Làm trên máy tính, đăng nhập **banhang.shopee.vn** bằng tài khoản chủ shop. Tên nút có thể khác vài chữ, vì hướng dẫn này viết khi chưa mở được trang của shop.

## Bước 1. Tệp đơn hàng

1. Vào **Quản lý đơn hàng**, chọn **Tất cả**. Tệp này có cả đơn huỷ. Đừng chọn riêng tab Đơn huỷ, vì sẽ không tính được tỉ lệ huỷ của từng món.
2. Chọn ngày đặt hàng **từ 02/12/2026 đến hôm nay**. Nếu Shopee không cho chọn dài như vậy thì tải làm hai lần, ngày trùng nhau cũng không sao.
3. Bấm **Xuất**, chờ tệp tạo xong rồi bấm **Tải về**.

## Bước 2. Tệp đánh giá

1. Vào **Đánh giá shop** (thường nằm trong mục Chăm sóc khách hàng hoặc Quản lý shop).
2. Chọn **đủ mọi mức sao**, từ 02/12/2026 đến hôm nay.
3. Bấm **Xuất** hoặc **Tải về**.

Không thấy nút xuất thì bỏ qua bước này. Công cụ vẫn chạy được chỉ với tệp đơn hàng.

## Bước 3. Để tệp vào đúng chỗ

Trong thư mục **Tải về** (Downloads) của máy, tạo thư mục tên **shopee-tubu** rồi kéo các tệp vào đó. Không cần đổi tên tệp, không cần mở ra sửa.

## Bước 4. Chạy một lệnh

Mở Terminal, dán dòng này rồi bấm Enter:

```
bash /Users/longla/coding/waves/tubu/shopee-ly-do-huy-26-12/chay.sh
```

Máy hỏi cho Terminal đọc thư mục Tải về thì bấm **Cho phép**.

Kết quả nằm ở **Tải về / shopee-tubu / ket-qua**:

- `bao-cao.md`: món cần sửa, lý do huỷ, việc cần làm.
- `mon-can-sua.csv`: đủ mọi món, mở bằng Excel.

## Khi máy báo "CHƯA CHẠY ĐƯỢC"

| Máy báo | Cách xử lý |
|---|---|
| Không thấy cột | Shopee đã đổi tên cột. Chép nguyên câu máy báo, gửi vào phiên làm việc |
| Tệp có mật khẩu | Mở bằng Excel, bỏ mật khẩu, lưu lại thành .xlsx |
| Tệp nén, thư mục con | Bấm đúp tệp nén, kéo tệp Excel bên trong ra thư mục `shopee-tubu`, xoá tệp nén |
| Không nhận ra tệp | Tải nhầm mục. Làm lại bước 1 |

Hai tệp tải về có tên và địa chỉ khách. Đừng gửi tệp gốc cho ai, xem xong thì xoá. Thư mục `ket-qua` không có tên, số điện thoại hay địa chỉ khách.
