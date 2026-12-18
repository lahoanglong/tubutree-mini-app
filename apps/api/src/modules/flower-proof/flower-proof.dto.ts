import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class AddFlowerProofDto {
  @IsString() @MaxLength(1000) url!: string;
  @IsOptional() @IsString() @MaxLength(400) note?: string;
}

export class FlowerProofFeedbackDto {
  /** Ảnh khách đang xem; không phải ảnh mới nhất thì 409. */
  @IsString() @MaxLength(64) proofId!: string;
  @IsIn(['APPROVED', 'CHANGE_REQUEST']) decision!: 'APPROVED' | 'CHANGE_REQUEST';
  @IsOptional() @IsString() @MaxLength(600) feedback?: string;
}
