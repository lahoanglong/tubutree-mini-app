import { Injectable, NotFoundException, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { SystemConfigService } from '../system-config/system-config.service';
import { readB2bGifting } from './b2b-gifting-config';

/**
 * Cờ `b2b.gifting_enabled` tắt thì route trả đúng thân 404 của một đường dẫn không tồn tại. Phải là guard: guard chạy trước ValidationPipe,
 * nếu chỉ kiểm cờ trong service thì thân sai vẫn nhận 400 kèm luật từng ô, lộ ra tính năng chưa mở.
 */
@Injectable()
export class B2bGiftingOpenGuard implements CanActivate {
  constructor(private readonly config: SystemConfigService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if ((await readB2bGifting(this.config)).enabled) return true;
    const req = context.switchToHttp().getRequest<{ method: string; url: string }>();
    throw new NotFoundException(`Cannot ${req.method} ${req.url}`);
  }
}
