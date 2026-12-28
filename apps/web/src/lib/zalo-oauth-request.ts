export const ZALO_APP_ID = process.env.NEXT_PUBLIC_ZALO_APP_ID ?? '';

/** Một lượt xin quyền Zalo đã tính xong, chưa ghi vào máy: chỉ thành lượt thật khi khách bấm (`openZaloLogin`). */
export interface ZaloOAuthRequest {
  state: string;
  verifier: string;
  url: string;
}

function randomString(len: number): string {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => ('0' + b.toString(16)).slice(-2)).join('');
}

async function sha256Base64Url(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * `state` ngẫu nhiên theo lượt, đối chiếu lại ở callback để chặn login CSRF: kẻ tấn công dùng code Zalo của chính họ dụ nạn nhân mở link callback
 * để bị đăng nhập nhầm vào tài khoản kẻ tấn công.
 */
export async function createZaloOAuthRequest(): Promise<ZaloOAuthRequest> {
  if (!ZALO_APP_ID) {
    console.error('Thiếu NEXT_PUBLIC_ZALO_APP_ID: chưa thể đăng nhập bằng Zalo.');
    throw new Error('Đăng nhập Zalo đang tạm ngưng. Bạn chọn cách đăng nhập khác nhé.');
  }
  const verifier = randomString(48);
  const state = randomString(16);
  const challenge = await sha256Base64Url(verifier);
  const redirectUri = `${window.location.origin}/dang-nhap/callback`;
  const url =
    `https://oauth.zaloapp.com/v4/permission?app_id=${encodeURIComponent(ZALO_APP_ID)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&code_challenge=${encodeURIComponent(challenge)}&state=${encodeURIComponent(state)}`;
  return { state, verifier, url };
}
