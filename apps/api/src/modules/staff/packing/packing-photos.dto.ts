import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { PACKING_CONTENT_TYPES, PACKING_MAX_PHOTO_BYTES, type PackingContentType } from './packing-storage.service';

/** Mã đơn quét được (mã trần). Không bao giờ nhận dữ liệu ảnh trong thân: `data:` bị chặn, trường lạ bị ValidationPipe toàn cục từ chối. */
const NOT_DATA_URL = /^(?!\s*data:)/i;

export class PresignPackingPhotoDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  @Matches(NOT_DATA_URL, { message: 'Không nhận dữ liệu ảnh dạng data URL' })
  code!: string;

  @IsIn(PACKING_CONTENT_TYPES as unknown as string[])
  contentType!: PackingContentType;

  @IsInt()
  @Min(1)
  @Max(PACKING_MAX_PHOTO_BYTES)
  bytes!: number;
}

export class ListPackingPhotosQuery {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  @Matches(NOT_DATA_URL, { message: 'Mã không hợp lệ' })
  code!: string;
}

export class HidePackingPhotoDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}
