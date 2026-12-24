import { ArrayMaxSize, IsArray, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { IsUploadedImage } from '../../../../common/uploaded-image';
import { Trim } from '../../../../common/decorators/trim.decorator';

export const GUEST_REVIEW_MAX_PHOTOS = 3;
/** 3 ảnh cùng phần chữ phải lọt trần thân `GUEST_REVIEW_BODY_LIMIT` (1 MB) của route này ở common/body-limits. */
export const GUEST_REVIEW_IMAGE_MAX_LENGTH = 300_000;

const IMAGE_MSG = { each: true, message: 'Ảnh đánh giá chưa đúng. Bạn chọn lại ảnh nhé.' };

/**
 * Đánh giá của khách không đăng nhập. Chỉ nhận ảnh gửi thẳng (data URL): đường dẫn ngoài không chứng minh được ai tải lên. Không nhận video, thẻ
 * cảm nhận hay mã đơn (đơn lấy từ đường dẫn và khoá theo dõi).
 */
export class GuestOrderReviewDto {
  @IsString() @IsNotEmpty() @MaxLength(200) slug!: string;
  @IsInt() @Min(1) @Max(5) rating!: number;
  @IsOptional() @Trim() @IsString() @MaxLength(2000) comment?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(GUEST_REVIEW_MAX_PHOTOS, { message: `Mỗi đánh giá tối đa ${GUEST_REVIEW_MAX_PHOTOS} ảnh.` })
  @Matches(/^data:/, IMAGE_MSG)
  @IsUploadedImage({ maxDataUrlLength: GUEST_REVIEW_IMAGE_MAX_LENGTH, allowGif: false, verifySignature: true }, IMAGE_MSG)
  images?: string[];
}
