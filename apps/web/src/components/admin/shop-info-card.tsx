'use client';

import { useState } from 'react';
import type { ConfigRow } from '@/lib/admin-client';
import { isBctNoticeUrl, normalizeRegistrationDate } from '@/lib/legal';
import { buildNotificationForm, countNotificationFormGaps } from '@tubutree/app-core/notification-form';
import { BTN_PRIMARY, BTN_SECONDARY, Field, INPUT_CLASS, Notice } from './ui';
import { configText, useConfigTextDrafts } from './use-config-text-drafts';
import { SITE_URL } from '@/lib/site';

const COMPANY_FIELDS = [
  { key: 'company.legal_name', label: 'Tên công ty', hint: 'Đúng tên trên giấy đăng ký kinh doanh. Hiện ở chân trang và các trang chính sách.', placeholder: 'Công ty TNHH ...' },
  { key: 'company.tax_code', label: 'Mã số thuế', hint: 'Hiện cho khách ở chân trang.', placeholder: '0123456789' },
  { key: 'company.address', label: 'Địa chỉ trụ sở', hint: 'Địa chỉ đã đăng ký kinh doanh.', placeholder: 'Số nhà, đường, phường, tỉnh' },
  { key: 'company.representative', label: 'Người đại diện theo pháp luật', hint: 'Họ tên đúng như trên giấy chứng nhận đăng ký doanh nghiệp. Hiện ở chân trang web và trang Về Tubu Tree; để trống thì ẩn.', placeholder: 'Họ và tên' },
  { key: 'company.business_registration_number', label: 'Số giấy chứng nhận đăng ký doanh nghiệp', hint: 'Nhập đúng số trên giấy. Để trống: doanh nghiệp dùng mã số thuế 10 số (mã số doanh nghiệp), hộ kinh doanh thì ẩn.', placeholder: 'Số ghi trên giấy chứng nhận' },
  { key: 'company.business_registration_date', label: 'Ngày cấp giấy chứng nhận', hint: 'Dạng ngày/tháng/năm, ví dụ 12/03/2020. Ngày không có thật hoặc chưa tới thì chân trang ẩn dòng này.', placeholder: 'dd/mm/yyyy' },
  { key: 'company.business_registration_place', label: 'Nơi cấp giấy chứng nhận', hint: 'Cơ quan đăng ký kinh doanh đã cấp giấy. Để trống thì ẩn.', placeholder: 'Sở Tài chính Thành phố ...' },
  { key: 'company.bct_notice_url', label: 'Link thông báo Bộ Công Thương', hint: 'Chỉ dán khi hồ sơ thông báo đã được xác nhận: link https tới Hệ thống quản lý hoạt động thương mại điện tử (online.gov.vn) gắn với biểu tượng xác nhận. Để trống thì ẩn huy hiệu "Đã thông báo Bộ Công Thương".', placeholder: 'https://online.gov.vn/...' },
] as const;

const BCT_URL_MAX = 500;
const REG_TEXT_MAX = 200;
const REG_NUMBER_MAX = 40;

/** Cùng luật với `bctNoticeUrl` ở API (company-config.ts) và isBctNoticeUrl của app-core: link API sẽ bỏ thì không cho lưu. */
function bctLinkProblem(value: string): string | null {
  if (value.length > BCT_URL_MAX) return `Link dài quá ${BCT_URL_MAX} ký tự.`;
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return 'Link phải bắt đầu bằng https:// và không có khoảng trắng.';
  }
  if (u.protocol !== 'https:') return 'Link phải bắt đầu bằng https:// và không có khoảng trắng.';
  if (u.username || u.password) return 'Link không được chứa tên đăng nhập hay mật khẩu.';
  if (!isBctNoticeUrl(value)) return 'Link phải thuộc tên miền online.gov.vn hoặc *.gov.vn (không có cổng riêng, không thừa khoảng trắng) thì huy hiệu mới hiện.';
  return null;
}

/** Cùng luật với company-config.ts của API: giá trị API sẽ bỏ thì không cho lưu, để khách không thấy dòng biến mất mà không biết lý do. */
function registrationProblem(key: string, value: string): string | null {
  if (value === '') return null;
  if (key === 'company.business_registration_date') return normalizeRegistrationDate(value) ? null : 'Ngày cấp phải dạng ngày/tháng/năm (ví dụ 12/03/2020), là ngày có thật, không trước 1990 và chưa tới.';
  if (key === 'company.business_registration_number') {
    return value.length <= REG_NUMBER_MAX && /^[0-9A-Za-z./\- ]+$/.test(value) ? null : `Số giấy chứng nhận chỉ gồm chữ số, chữ không dấu, dấu - / . và khoảng trắng, tối đa ${REG_NUMBER_MAX} ký tự.`;
  }
  if (key === 'company.representative' || key === 'company.business_registration_place') return value.length <= REG_TEXT_MAX ? null : `Dài quá ${REG_TEXT_MAX} ký tự.`;
  return null;
}

/** Thông tin cửa hàng hiện ở chân trang và các trang chính sách; các bài chính sách soạn ở `LegalPagesCard`. */
export function ShopInfoCard({ rows }: { rows: ConfigRow[] | undefined }) {
  const { valueOf, savedValueOf, dirty, setValue, save, msg } = useConfigTextDrafts(rows);

  const companyKeys = COMPANY_FIELDS.map((f) => f.key as string);
  const companyDirty = companyKeys.some(dirty);
  const bct = valueOf('company.bct_notice_url').trim();
  const bctProblem = bct === '' ? null : bctLinkProblem(bct);
  const [formInfo, setFormInfo] = useState<string | null>(null);
  /** Tải tờ khai Mẫu 01 điền sẵn từ các ô đã LƯU ở trên (không lấy chữ đang gõ dở), để tệp khớp với cái khách thấy. */
  const downloadForm = () => {
    const md = buildNotificationForm({
      siteUrl: SITE_URL,
      hotline: configText(rows,'support.hotline'),
      email: configText(rows,'support.email'),
      company: {
        legalName: configText(rows,'company.legal_name'),
        taxCode: configText(rows,'company.tax_code'),
        address: configText(rows,'company.address'),
        representative: configText(rows,'company.representative'),
        registrationNumber: configText(rows,'company.business_registration_number'),
        registrationDate: configText(rows,'company.business_registration_date'),
        registrationPlace: configText(rows,'company.business_registration_place'),
      },
    });
    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'to-khai-thong-bao-mau-01.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Thu hồi chậm một nhịp: một số trình duyệt bắt đầu tải sau lệnh click, thu hồi ngay sẽ được tệp rỗng.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setFormInfo(`Đã tải tờ khai. Còn ${countNotificationFormGaps(md)} ô chờ điền, đối chiếu với tờ khai trên Cổng dịch vụ công quốc gia trước khi nộp.`);
  };
  const registrationProblems = companyKeys.map((k) => ({ key: k, problem: registrationProblem(k, savedValueOf(k)) })).filter((p): p is { key: string; problem: string } => p.problem !== null);

  return (
    <section aria-labelledby="shop-info-title" data-shop-info className="rounded-card border border-stone-200 bg-stone-0 p-4 shadow-card">
      <h2 id="shop-info-title" className="font-display text-base font-semibold text-stone-900">Thông tin cửa hàng</h2>
      <p className="mt-0.5 text-xs text-stone-600">Hiện cho khách ở chân trang và các trang chính sách. Gõ chữ bình thường, không cần dấu ngoặc kép.</p>

      <div className="mt-3 space-y-3">
        {COMPANY_FIELDS.map((f) => (
          <Field key={f.key} label={f.label} hint={f.hint}>
            <input
              type={f.key === 'company.bct_notice_url' ? 'url' : 'text'}
              value={valueOf(f.key)}
              placeholder={f.placeholder}
              onChange={(e) => setValue(f.key, e.target.value)}
              className={INPUT_CLASS}
            />
          </Field>
        ))}
        {bctProblem && <Notice tone="warning">{bctProblem}</Notice>}
        {registrationProblems.map((p) => (
          <Notice key={p.key} tone="warning">
            {p.problem}
          </Notice>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={!companyDirty || save.isPending || !!bctProblem || registrationProblems.length > 0} onClick={() => save.mutate(companyKeys.filter(dirty))} className={BTN_PRIMARY}>
            Lưu thông tin cửa hàng
          </button>
          {msg && companyKeys.includes(msg.key) && (
            <span role={msg.ok ? 'status' : 'alert'} className={`text-xs ${msg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{msg.text}</span>
          )}
        </div>
        <p className="text-xs text-stone-500">Trang khách cập nhật sau tối đa 5 phút, chân trang tối đa 1 giờ.</p>
        <div className="flex flex-wrap items-center gap-3 border-t border-stone-100 pt-3">
          <button type="button" onClick={downloadForm} className={BTN_SECONDARY}>
            Tải tờ khai thông báo (Mẫu 01)
          </button>
          {formInfo && (
            <span role="status" className="text-xs text-stone-600">
              {formInfo}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
