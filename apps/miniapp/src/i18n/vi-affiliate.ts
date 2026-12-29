/** Chữ của trang Cộng tác viên: điều khoản và Học viện CTV. Tách khỏi `vi.ts` vì chỉ màn tải lười dùng: `vi.ts` nằm trong gói đầu của Mini App. Quy tắc chữ như `vi.ts`. */
// Đổi nội dung điều khoản thì PHẢI tăng `version` để máy chủ ghi nhận lần đồng ý mới.
export const viCtvTerms = {
  version: '2026-10',
  heading: 'Điều khoản hoa hồng & thuế',
  items: [
    'Hoa hồng tính theo tỷ lệ của từng sản phẩm, hiển thị trong ứng dụng.',
    'Hoa hồng chỉ được chốt khi đơn đã giao và hết thời gian đổi/trả. Đơn bị huỷ, hoàn hoặc trả hàng thì hoa hồng của đơn đó bị thu hồi.',
    'Không tự mua, lên đơn ảo hoặc dùng số điện thoại của chính mình để hưởng hoa hồng. Tubu Tree có quyền từ chối hoặc thu hồi hoa hồng khi phát hiện gian lận.',
    'Hoa hồng là thu nhập của bạn: bạn tự kê khai và nộp thuế theo quy định. Khi pháp luật yêu cầu, Tubu Tree có thể khấu trừ thuế trước khi chi trả.',
  ],
  agree: 'Tôi đã đọc và đồng ý với điều khoản hoa hồng & thuế của CTV Tubu Tree',
  mustAgree: 'Chọn ô đồng ý điều khoản để đăng ký',
  needZalo: 'Liên kết Zalo để nhận hoa hồng: bấm Đăng ký lại và cho phép dùng số điện thoại.',
} as const;

export const viAcademy = {
  title: 'Học viện CTV',
  subtitle: 'Học kỹ năng bán hàng, làm CTV giỏi hơn mỗi ngày',
  entry: 'Học viện CTV',
  entryHint: 'Khoá học đào tạo dành cho CTV',
  empty: 'Chưa có khoá học nào',
  emptyBody: 'Tubu sẽ thêm khoá học đào tạo cho CTV, bạn quay lại sau nhé.',
  progress: (done: number, total: number) => `${done}/${total} bài đã học`,
  completed: 'Đã hoàn thành',
  backToCtv: 'Về trang Cộng tác viên',
  videoOnWeb: 'Xem video trên web Tubu Tree',
  noLessons: 'Khoá này chưa có bài học',
  backToList: 'Về danh sách khoá học',
  markDone: 'Đánh dấu đã học',
  markDoneOk: 'Đã đánh dấu hoàn thành bài học 🎉',
  alreadyDone: 'Đã học xong',
  ctvOnlyTitle: 'Học viện CTV dành cho cộng tác viên',
  ctvOnlyBody: 'Tài khoản chưa có quyền học. Tìm hiểu cách trở thành cộng tác viên nhé.',
  ctvOnlyCta: 'Tìm hiểu về CTV',
} as const;
