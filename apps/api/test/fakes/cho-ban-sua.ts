/**
 * Khẳng định đang đỏ vì bản sửa nằm ở nhánh khác. Còn đỏ thì ca kiểm vẫn qua; bản sửa đã vào thì ném lỗi, buộc gỡ dấu chờ để khẳng định
 * thành cổng thật. Chỉ bọc đúng khẳng định, không bọc bước dựng cảnh: cảnh dựng hỏng phải đỏ ngay.
 */
export async function choBanSua(branch: string, check: () => void | Promise<void>): Promise<void> {
  try {
    await check();
  } catch {
    return;
  }
  throw new Error(`Bản sửa ở ${branch} đã có: gỡ choBanSua(...) và giữ lại khẳng định bên trong.`);
}
