/**
 * Chữ đồng ý định vị khi chấm công (CHỜ CHỦ DUYỆT). Đổi chữ thì tăng `LOCATION_CONSENT_VERSION`: nhân viên phải đồng ý lại bản mới,
 * các dòng đồng ý cũ giữ nguyên làm bằng chứng. Máy chủ chỉ nhận đồng ý đúng phiên bản này.
 */
export const LOCATION_CONSENT_VERSION = 'v1';

export const LOCATION_CONSENT_TEXT =
  'Khi bấm Vào ca, Tubu Tree dùng vị trí điện thoại của bạn để kiểm tra bạn đang ở khu vực làm việc. Tubu Tree lưu toạ độ và địa chỉ IP lúc vào ca để tính giờ công và đối chiếu khi cần. ' +
  'Trong ca, ứng dụng kiểm tra vị trí định kỳ nhưng không lưu toạ độ; nếu bạn ra khỏi khu vực, ca có thể tự kết thúc. Tubu Tree không theo dõi bạn ngoài giờ làm.';
// Câu hỏi chủ: thời hạn giữ dữ liệu vị trí/IP, và nhân viên rút đồng ý bằng cách nào (hiện chưa có chức năng rút).

export const LOCATION_CONSENT_REQUIRED_MESSAGE = 'Bạn cần đồng ý cho Tubu Tree dùng vị trí để chấm công trước khi vào ca.';
