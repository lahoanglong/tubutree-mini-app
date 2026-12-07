import { Body, Controller, Headers, HttpCode, HttpException, Post } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { MssSignedRoute } from '../integrations/mss/mss-inbound.guard';
import { MssAdminCommandName, MssAdminCommandParseError, parseMssAdminCommand } from './mss-admin-command.parse';
import { MssAdminCommandsService, type MssCommandReply } from './mss-admin-commands.service';

/**
 * Lệnh quản trị từ MSS (W328, orders-console v1): `POST /api/integrations/mss/admin-command/<command>`. Chỉ sau MssInboundGuard (HMAC
 * v1 trên thân thô). Chữ ký không buộc đường dẫn nên thân tự buộc: `command` phải khớp đường dẫn, `issued_at` phải bằng
 * `X-Mss-Timestamp`. Cờ mss.admin_commands_enabled tắt thì mọi lệnh 403 `commands_disabled`.
 */
@Controller('integrations/mss/admin-command')
@MssSignedRoute()
@SkipThrottle()
export class MssAdminCommandsController {
  constructor(private readonly commands: MssAdminCommandsService) {}

  @Post('order.status')
  @HttpCode(200)
  orderStatus(@Body() body: unknown, @Headers('x-mss-timestamp') ts: string | undefined): Promise<MssCommandReply> {
    return this.handle('order.status', body, ts);
  }

  @Post('order.staff_note')
  @HttpCode(200)
  orderStaffNote(@Body() body: unknown, @Headers('x-mss-timestamp') ts: string | undefined): Promise<MssCommandReply> {
    return this.handle('order.staff_note', body, ts);
  }

  @Post('order.confirm_payment')
  @HttpCode(200)
  orderConfirmPayment(@Body() body: unknown, @Headers('x-mss-timestamp') ts: string | undefined): Promise<MssCommandReply> {
    return this.handle('order.confirm_payment', body, ts);
  }

  private async handle(route: MssAdminCommandName, body: unknown, ts: string | undefined): Promise<MssCommandReply> {
    let cmd;
    try {
      cmd = parseMssAdminCommand(route, body, ts);
    } catch (e) {
      if (e instanceof MssAdminCommandParseError) throw new HttpException({ error: e.code, message: e.message }, 400);
      throw e;
    }
    return this.commands.execute(cmd);
  }
}
