import { DEFAULT_LEGAL_SUPPORT, LEGAL_PAGES, LEGAL_SLUGS, TUBU_TREE_MERCHANT, TUBU_TREE_REGISTRATION, merchantIdentityOrDefault, type MerchantIdentityInput } from './legal-core';

/**
 * Tờ khai thông báo website TMĐT bán hàng (Mẫu số 01, Phụ lục II, NĐ 248/2026/NĐ-CP) điền sẵn từ cấu hình `company.*`. Module thuần.
 * Không bịa: ô nào chưa có dữ liệu thật thì ghi `[CHƯA CÓ: nội dung]` để chủ tự điền. Danh sách ô lấy từ bản đọc ngày 03/12/2026 qua trang
 * trung gian, chưa đối chiếu biểu mẫu gốc: chủ phải đối chiếu với tờ khai trên Cổng dịch vụ công quốc gia trước khi nộp.
 */
export interface NotificationFormCompany extends MerchantIdentityInput {
  representative?: string | null;
  registrationNumber?: string | null;
  registrationDate?: string | null;
  registrationPlace?: string | null;
}

export interface NotificationFormInput {
  company?: NotificationFormCompany | null;
  /** Địa chỉ gốc của website, ví dụ `https://app.tubutree.com`. Rỗng thì ghi ô chưa có. */
  siteUrl?: string | null;
  hotline?: string | null;
  email?: string | null;
}

const missing = (what: string) => `[CHƯA CÓ: ${what}]`;
const clean = (v: string | null | undefined): string | null => {
  const t = typeof v === 'string' ? v.trim() : '';
  return t === '' ? null : t;
};
/** Giá trị hoặc ô chờ điền; không để dòng trống làm tờ khai trông như đã đủ. */
const val = (v: string | null | undefined, what: string) => clean(v) ?? missing(what);

export const NOTIFICATION_FORM_PLACEHOLDER_PREFIX = '[CHƯA CÓ:';

/** Số ô còn `[CHƯA CÓ: ...]` trong tờ khai: chủ biết còn bao nhiêu chỗ phải điền. */
export function countNotificationFormGaps(markdown: string): number {
  return markdown.split(NOTIFICATION_FORM_PLACEHOLDER_PREFIX).length - 1;
}

export function buildNotificationForm(input: NotificationFormInput = {}): string {
  const id = merchantIdentityOrDefault(input.company);
  const isTubu = id.taxCode === TUBU_TREE_MERCHANT.taxCode;
  const c = input.company ?? {};
  // Doanh nghiệp: mã số doanh nghiệp trùng mã số thuế (Luật Doanh nghiệp 2020), nên chưa nhập số giấy thì dùng MST của chính Tubu Tree.
  const regNumber = clean(c.registrationNumber) ?? (isTubu ? id.taxCode : null);
  const regDate = clean(c.registrationDate) ?? (isTubu ? TUBU_TREE_REGISTRATION.date : null);
  const regPlace = clean(c.registrationPlace) ?? (isTubu ? TUBU_TREE_REGISTRATION.place : null);
  const site = clean(input.siteUrl)?.replace(/\/+$/, '') ?? null;
  const support = { hotline: clean(input.hotline) ?? DEFAULT_LEGAL_SUPPORT.hotline, email: clean(input.email) ?? DEFAULT_LEGAL_SUPPORT.email };
  const rep = clean(c.representative);
  const policies = LEGAL_SLUGS.map((slug) => `  - ${LEGAL_PAGES[slug].title}: ${site ? `${site}/chinh-sach/${slug}` : missing('địa chỉ website')}`);

  const lines = [
    '# Tờ khai thông báo website thương mại điện tử bán hàng (Mẫu số 01, Phụ lục II, NĐ 248/2026/NĐ-CP)',
    '',
    'Bản điền sẵn từ cấu hình Tubu Tree. Ô ghi `[CHƯA CÓ: nội dung cần điền]` là chỗ chủ tự điền. Đối chiếu từng ô với tờ khai trên Cổng dịch vụ công quốc gia trước khi nộp: danh sách ô dưới đây chưa đối chiếu biểu mẫu gốc.',
    '',
    '## Phần 1. Chủ quản nền tảng',
    '',
    `- Tên chủ quản: ${val(id.legalName, 'tên công ty')}`,
    `- Giấy tờ đăng ký: Giấy chứng nhận đăng ký doanh nghiệp số ${val(regNumber, 'số giấy chứng nhận ĐKDN')}, cấp ngày ${val(regDate, 'ngày cấp')}, nơi cấp ${val(regPlace, 'nơi cấp')}`,
    `- Mã số thuế: ${val(id.taxCode, 'mã số thuế')}`,
    `- Địa chỉ trụ sở: ${val(id.address, 'địa chỉ trụ sở')}`,
    `- Email nhận thông tin: ${support.email}`,
    `- Điện thoại: ${support.hotline}`,
    `- Người đại diện theo pháp luật: ${val(rep, 'họ tên người đại diện, nhập ở Quản trị, mục Cấu hình')}`,
    `- Người chịu trách nhiệm quản lý, vận hành nền tảng: ${missing('họ tên, chức danh, liên hệ')}`,
    '',
    '## Phần 2. Thủ tục',
    '',
    '- [x] Thông báo',
    '- [ ] Sửa đổi, bổ sung thông tin đã thông báo',
    '- [ ] Chấm dứt thông báo',
    '',
    '## Phần 3. Thông tin nền tảng',
    '',
    `- Địa chỉ website: ${site ?? missing('địa chỉ website')}`,
    `- Chủ sở hữu tên miền: ${missing('tên người hoặc tổ chức đứng tên tên miền')}`,
    `- Logo website: ${missing('tệp logo')}`,
    `- Đơn vị cung cấp hosting: ${missing('tên đơn vị hosting')}`,
    `- Ứng dụng di động (Zalo Mini App "Tubu Tree"): chỉ khai khi Zalo đã duyệt và phát hành. Nơi tải: ${missing('đường dẫn Mini App')}`,
    `- Loại hàng hóa, dịch vụ: ${missing('ngành hàng, khớp ngành nghề trên giấy ĐKDN')}`,
    '- Ngôn ngữ: Tiếng Việt',
    '- Liên kết chính sách đã công khai (bảo mật, giá, thanh toán, giao hàng, đổi trả, hoàn tiền nằm trong các trang dưới đây):',
    ...policies,
    `- Liên kết tiếp nhận khiếu nại: ${support.email} và hotline ${support.hotline}; chi tiết trong Điều khoản sử dụng, mục Khiếu nại`,
    `- Điều kiện hạn chế (nếu có): ${missing('điều kiện hạn chế, nếu không có ghi "Không"')}`,
    '',
    '## Phần 4. Lý do chấm dứt',
    '',
    'Bỏ trống (không áp dụng khi thông báo mới).',
    '',
    '## Phần 5. Cam kết',
    '',
    `Chủ quản cam kết thông tin trên là chính xác. Ngày: ${missing('ngày nộp')}. Người đại diện ký: ${rep ?? missing('họ tên người đại diện')}`,
    '',
  ];
  return lines.join('\n');
}
