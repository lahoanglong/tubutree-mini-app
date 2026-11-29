'use client';

import type { ReactNode } from 'react';

/**
 * Bọc khe nội dung route (`children` của layout) khi khe nằm ngay dưới một thẻ HTML. Lúc hydrate, dòng RSC của trang có thể chưa tới (HTML dài,
 * máy chậm): con của khe là phần tử lười và lượt dựng tạm dừng ở cha của nó. React (bản 19.2 Next đóng gói) dựng lại một thẻ HTML tạm dừng bằng
 * cách giành nút DOM thêm lần nữa trong khi con trỏ hydrate đã ở bên trong thẻ, nên giành nhầm nút con và báo "Hydration failed" (#418) chập
 * chờn. Thành phần hàm tạm dừng thì dựng lại không giành nút nào. Dùng `<div><RouteSlot>{children}</RouteSlot></div>`, không `<div>{children}</div>`.
 */
export function RouteSlot({ children }: { children: ReactNode }) {
  return children;
}
