// Khối tải lười "Vận hành" của /admin. Mỗi khối là một chunk: mỗi chunk lười thêm khoảng 18 B vào bảng chunk mọi trang (kể cả /vuon-xanh sát trần),
// nên 13 tab gom thành 4 khối theo nghiệp vụ. Tab mở nhiều nhất (Đơn hàng) đi cùng hai tab nhẹ, không kéo theo mã Cấu hình.
export { OrdersTab } from './orders-tab';
export { ReturnsTab } from './returns-tab';
export { DashboardTab } from './dashboard-tab';
