import type { B2bGiftingKind } from '@tubutree/shared-types';
import type { HttpClient } from '../http';

export interface B2bInquiryBody {
  companyName: string;
  phone: string;
  quantity: number;
  kind?: B2bGiftingKind;
  source: 'miniapp' | 'web';
  /** Khoá chống gửi đúp, sinh một lần mỗi khi mở biểu mẫu: gửi lại (mạng chập, bấm đúp) trả đúng yêu cầu cũ. */
  clientKey: string;
  /** Ô bẫy máy tự điền: người thật để trống. */
  website: string;
  /** Mili giây từ lúc mở biểu mẫu tới lúc gửi. */
  fillMs: number;
}

export interface B2bInquiryReceipt {
  id: string;
  discountPct: number;
}

/** Trần `fillMs` máy chủ nhận: trang mở quá một ngày vẫn phải gửi được. */
const MAX_FILL_MS = 86_400_000;

/** Gửi yêu cầu báo giá quà doanh nghiệp. Không bắt đăng nhập; có phiên thì máy chủ gắn tài khoản. */
export const submitB2bInquiry = (http: HttpClient, body: B2bInquiryBody) =>
  http.post<B2bInquiryReceipt>('/b2b-gifting/inquiries', { ...body, fillMs: Math.min(body.fillMs, MAX_FILL_MS) });
