/**
 * Khẳng định đang đỏ vì bản sửa nằm ở nhánh khác. Đỏ đúng lỗi đã biết (`known` khớp lời báo) thì trả `false` và ca kiểm vẫn qua; đỏ vì lý do khác thì
 * ném lại; bản sửa đã vào thì ném lỗi, buộc gỡ dấu chờ để khẳng định thành cổng thật. Chỉ bọc đúng một khẳng định, không bọc bước thao tác.
 */
export async function choBanSua(branch: string, known: RegExp, check: () => void | Promise<void>): Promise<boolean> {
  try {
    await check();
  } catch (e) {
    // eslint-disable-next-line no-control-regex -- lời báo của jest, vitest và Playwright có mã màu xen giữa chữ
    const message = (e instanceof Error ? e.message : String(e)).replace(/\u001b\[\d*m/g, '');
    if (known.test(message)) return false;
    throw e;
  }
  throw new Error(`Bản sửa ở ${branch} đã có: gỡ choBanSua(...) và giữ lại khẳng định bên trong.`);
}
