import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * POST /api/auth/link-zalo — tài khoản Email đang đăng nhập gắn tài khoản Zalo của chính mình (Zalo Web Login OAuth v4, PKCE).
 * Bắt buộc JWT: máy chủ chỉ gắn Zalo vào đúng tài khoản của phiên đang chạy (AuthService.linkZaloToEmailAccount).
 */
export class LinkZaloDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  code!: string;

  /** code_verifier của PKCE (web sinh ra lúc bấm "Xác minh bằng Zalo"). */
  @IsOptional()
  @IsString()
  @MaxLength(256)
  codeVerifier?: string;
}
