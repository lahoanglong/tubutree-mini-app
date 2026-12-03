import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { ZaloOaTokenService } from '../zns/zalo-oa-token.service';

/**
 * Client gửi tin "Tư vấn/CSKH" qua Zalo OA — KHÁC API ZNS templated (`ZnsClient`): đây là
 * tin nhắn văn bản tự do, chỉ gửi được trong cửa sổ 48h kể từ tương tác cuối của user
 * (§ docs/2026-07-05-retention-ctv-conversion-research.md). Dùng cho CSKH quick-reply/auto-reply.
 *
 * Hợp đồng gọi (endpoint, header `access_token`, thân `recipient.user_id` + `message.text`, trả `error: 0`) chưa đối chiếu với tài liệu
 * chính thức (trang tài liệu Zalo dựng bằng JS, máy không đọc được) và chưa thử với token thật: các bước chủ làm khi go-live nằm ở
 * docs/launch/zalo-oa-cs-golive-checklist.md. Không thêm số mã lỗi Zalo ở đây khi chưa thấy tài liệu.
 */
/** FOLLOWER / NOT_FOLLOWER: Zalo trả rõ. UNKNOWN: chưa cấu hình token, lỗi mạng, mã lỗi Zalo, hay thân lạ (vd không có `user_is_follower`). */
/** Giới hạn độ dài tin văn bản CSKH (nguồn thứ cấp: tài liệu SDK bên thứ ba; chưa xác nhận ở tài liệu Zalo). Vượt thì cắt, không để Zalo từ chối cả tin. */
export const ZALO_OA_CS_TEXT_MAX = 2000;

/** Cắt theo ký tự Unicode (không bẻ đôi emoji/cặp thay thế); tin vừa giới hạn giữ nguyên. */
function capCsText(text: string): string {
  if (text.length <= ZALO_OA_CS_TEXT_MAX) return text;
  let cut = text.slice(0, ZALO_OA_CS_TEXT_MAX - 1);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return `${cut}…`;
}

export type ZaloOaFollowStatus = 'FOLLOWER' | 'NOT_FOLLOWER' | 'UNKNOWN';

@Injectable()
export class ZaloOaMessageClient {
  private readonly logger = new Logger(ZaloOaMessageClient.name);
  private readonly baseUrl = 'https://openapi.zalo.me/v3.0/oa/message/cs';
  private readonly userDetailUrl = 'https://openapi.zalo.me/v3.0/oa/user/detail';

  constructor(private readonly tokens: ZaloOaTokenService) {}

  /** Token OA đã có chưa (nơi gọi bỏ hẳn kênh OA và ghi lý do, thay vì gọi rồi nhận false). */
  async isConfigured(): Promise<boolean> {
    return Boolean(await this.tokens.getAccessToken());
  }

  /**
   * Người dùng có đang quan tâm OA không, qua API thông tin người dùng của OA (chỉ đọc). Chỉ `user_is_follower === true` mới là FOLLOWER: thân
   * không mang trường này (định dạng Zalo đổi, OA không có quyền đọc) thì UNKNOWN, nơi gọi coi như chưa quan tâm và không gửi.
   * Tên trường `user_is_follower` chờ đối chiếu với token thật (docs/launch/zalo-oa-cs-golive-checklist.md, bước 3).
   */
  async followerStatus(zaloUserId: string): Promise<ZaloOaFollowStatus> {
    const accessToken = await this.tokens.getAccessToken();
    if (!accessToken) return 'UNKNOWN';
    try {
      const res = await axios.get(this.userDetailUrl, {
        params: { data: JSON.stringify({ user_id: zaloUserId }) },
        headers: { access_token: accessToken },
        timeout: 10000,
      });
      const body = (res?.data ?? {}) as { error?: unknown; message?: unknown; data?: { user_is_follower?: unknown } };
      const code = typeof body.error === 'string' && body.error.trim() !== '' ? Number(body.error) : body.error;
      if (code !== 0) {
        this.logger.warn(`Zalo OA không đọc được trạng thái quan tâm: mã ${code ?? 'n/a'} — ${typeof body.message === 'string' && body.message ? body.message : 'không có thông điệp'}`);
        return 'UNKNOWN';
      }
      const follower = body.data?.user_is_follower;
      return follower === true ? 'FOLLOWER' : follower === false ? 'NOT_FOLLOWER' : 'UNKNOWN';
    } catch (err) {
      this.logger.warn(`Đọc trạng thái quan tâm Zalo OA thất bại: ${err instanceof Error ? err.message : String(err)}`);
      return 'UNKNOWN';
    }
  }

  async sendText(zaloUserId: string, text: string): Promise<boolean> {
    const accessToken = await this.tokens.getAccessToken();
    if (!accessToken) {
      this.logger.warn(`Zalo OA chưa cấu hình access token — skip gửi tin CSKH cho ${zaloUserId}.`);
      return false;
    }
    try {
      const res = await axios.post(
        this.baseUrl,
        { recipient: { user_id: zaloUserId }, message: { text: capCsText(text) } },
        { headers: { access_token: accessToken }, timeout: 10000 },
      );
      // Zalo trả HTTP 200 kèm lỗi nghiệp vụ trong body (hết cửa sổ 48h, token hết hạn...): chỉ `error === 0` là đã gửi.
      const body = (res?.data ?? {}) as { error?: unknown; message?: unknown };
      const code = typeof body.error === 'string' && body.error.trim() !== '' ? Number(body.error) : body.error;
      if (code !== 0) {
        this.logger.error(`Zalo OA không gửi được tin CSKH: mã ${code ?? 'n/a'} — ${typeof body.message === 'string' && body.message ? body.message : 'không có thông điệp'}`);
        return false;
      }
      return true;
    } catch (err) {
      this.logger.error(`Gửi tin CSKH Zalo OA thất bại: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }
}
