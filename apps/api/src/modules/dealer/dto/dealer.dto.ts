import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  registerDecorator,
} from 'class-validator';
import { DEFAULT_MAX_DATA_URL_LENGTH, IsUploadedImage } from '../../../common/uploaded-image';
import type { UploadedImageOptions } from '../../../common/uploaded-image';
import { InvoiceRequestDto, TAX_CODE_RE } from '../../checkout/dto/checkout.dto';
import { Trim } from '../../../common/decorators/trim.decorator';
import { trimInvisible } from '../../../common/text-trim';

// Trần bằng trần mà API nhận cho ảnh base64 nói chung (và ≥ trần nén của web, MAX_UPLOAD_DATA_URL_LENGTH): ảnh giấy tờ nhiều chi tiết
// có thể ra ~800 nghìn ký tự. 3 ảnh + chữ vẫn dưới trần thân 10mb của /api/dealer (body-limits.ts).
export const DEALER_IMAGE: UploadedImageOptions = {
  maxDataUrlLength: DEFAULT_MAX_DATA_URL_LENGTH,
  verifySignature: true,
};
const DEALER_IMAGE_MSG = { message: 'Ảnh quá nặng hoặc không hợp lệ. Hãy chụp lại hoặc chọn ảnh nhỏ hơn.' };

// Ô tuỳ chọn mà khách gõ rồi xoá thì client gửi chuỗi rỗng: coi như không gửi.
const blankToUndefined = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const t = trimInvisible(value);
  return t === '' ? undefined : t;
};

/** Số liên hệ của doanh nghiệp sau chuẩn hoá: di động 0[35789] + 8 số (cùng đầu số với PHONE_LIKE) hoặc số bàn 02 + 9 số. */
const VN_BUSINESS_PHONE = /^(?:0[35789]\d{8}|02\d{9})$/;
const PHONE_MSG = 'Số điện thoại không hợp lệ (di động hoặc số bàn, bắt đầu bằng 0, +84 hoặc 84).';

/** Bỏ ký tự không phải số, đổi tiền tố 84 thành 0 (đi thẳng sang Pancake nên lưu một dạng 0xxxxxxxxx). Chuỗi không phải số VN giữ nguyên để validator báo lỗi. */
export function normalizeBusinessPhone(raw: string): string {
  const local = raw.replace(/\D/g, '').replace(/^84/, '0');
  return VN_BUSINESS_PHONE.test(local) ? local : raw;
}
function IsVnBusinessPhone() {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'isVnBusinessPhone',
      target: object.constructor,
      propertyName,
      options: { message: PHONE_MSG },
      validator: { validate: (v: unknown) => typeof v === 'string' && VN_BUSINESS_PHONE.test(v) },
    });
  };
}

export class ApplyDealerDto {
  @Trim() @IsString() @MaxLength(120) businessName!: string;
  @IsOptional() @Transform(blankToUndefined) @IsString() @Matches(TAX_CODE_RE, { message: 'Mã số thuế gồm 10 số (chi nhánh thêm -3 số) hoặc 12 số.' }) taxCode?: string;
  @Trim() @IsString() @MaxLength(120) ownerName!: string;
  @Transform(({ value }) => (typeof value === 'string' ? normalizeBusinessPhone(value) : value)) @IsString() @MaxLength(30) @IsVnBusinessPhone() phone!: string;
  @Trim() @IsString() @MaxLength(500) address!: string;
  @IsUploadedImage(DEALER_IMAGE, DEALER_IMAGE_MSG) cccdFrontUrl!: string;
  @IsUploadedImage(DEALER_IMAGE, DEALER_IMAGE_MSG) cccdBackUrl!: string;
  @IsOptional() @Transform(blankToUndefined) @IsUploadedImage(DEALER_IMAGE, DEALER_IMAGE_MSG) storeFrontUrl?: string;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) monthlyVolumeEstimate?: number;
  @IsOptional() @Trim() @IsString() @MaxLength(1000) notes?: string;
}

/** Trần số lượng một dòng đơn đại lý, cùng trần với ô số lượng bảng giá (`DEALER_MAX_QTY` ở app-core). */
export const DEALER_ORDER_LINE_MAX_QTY = 9999;
/** Mã trong sổ (phân loại, địa chỉ) là chuỗi ngắn; trần rộng hơn cuid để không chặn nhầm, đủ nhỏ để body 10mb của /dealer/* không chứa được rác. */
export const DEALER_ID_MAX = 64;
const DEALER_ORDER_NOTE_MAX = 500;

export class DealerOrderLine {
  @IsString() @MaxLength(DEALER_ID_MAX) variationId!: string;
  @IsInt() @Min(1) @Max(DEALER_ORDER_LINE_MAX_QTY) quantity!: number;
}

export class DealerOrderDto {
  @IsArray()
  @ArrayMinSize(1)
  // Xem chú thích cùng loại ở place-order-for-customer.dto.ts — mỗi dòng là 1 vòng truy vấn.
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => DealerOrderLine)
  items!: DealerOrderLine[];

  @IsIn(['CREDIT', 'PREPAID']) paymentMethod!: string;
  @IsOptional() @Trim() @IsString() @MaxLength(DEALER_ORDER_NOTE_MAX) note?: string;
  /** Địa chỉ nhận trong sổ địa chỉ của đại lý. Bỏ trống → địa chỉ mặc định, rồi tới địa chỉ trong hồ sơ đại lý. */
  @IsOptional() @IsString() @MaxLength(DEALER_ID_MAX) addressId?: string;
  /** Yêu cầu xuất hoá đơn VAT cho đơn này, cùng luật với thanh toán lẻ. */
  @IsOptional() @ValidateNested() @Type(() => InvoiceRequestDto) invoiceRequest?: InvoiceRequestDto;
}

/** Số đơn tối đa trong một lần gửi yêu cầu hoá đơn VAT (mỗi đơn là một lệnh ghi có điều kiện). */
export const DEALER_INVOICE_BATCH_MAX = 50;

/** Gửi yêu cầu hoá đơn VAT cho nhiều đơn đại lý đã đặt, cùng một thông tin xuất hoá đơn. */
export class DealerInvoiceRequestDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(DEALER_INVOICE_BATCH_MAX)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  orderCodes!: string[];

  @ValidateNested() @Type(() => InvoiceRequestDto) invoice!: InvoiceRequestDto;
  /** Lưu thông tin này làm mặc định cho lần sau. */
  @IsOptional() @IsBoolean() save?: boolean;
}
