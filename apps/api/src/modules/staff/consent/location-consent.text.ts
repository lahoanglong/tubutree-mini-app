/**
 * Chữ đồng ý định vị khi chấm công (CHỜ CHỦ DUYỆT). Đổi chữ thì tăng `LOCATION_CONSENT_VERSION`: nhân viên phải đồng ý lại bản mới,
 * các dòng đồng ý cũ giữ nguyên làm bằng chứng. Máy chủ chỉ nhận đồng ý đúng phiên bản này.
 */
export const LOCATION_CONSENT_VERSION = 'v1';

export const LOCATION_CONSENT_TEXT =
  'Khi chấm công, Tubu Tree dùng vị trí điện thoại của bạn để kiểm tra bạn đang ở khu vực làm việc. Tubu Tree lưu toạ độ lúc vào ca, lúc ra ca và các nhịp kiểm tra trong ca, ' +
  'chỉ để tính giờ công và đối chiếu khi cần, không theo dõi bạn ngoài giờ làm. Bạn có thể ngừng chấm công bất cứ lúc nào bằng cách báo quản lý.';

export const LOCATION_CONSENT_REQUIRED_MESSAGE = 'Bạn cần đồng ý cho Tubu Tree dùng vị trí để chấm công trước khi vào ca.';
