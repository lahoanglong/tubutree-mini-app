import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UseGuards, applyDecorators } from '@nestjs/common';
import type { JwtPayload } from '@tubutree/shared-types';
import { LOCATION_CONSENT_REQUIRED_MESSAGE } from './location-consent.text';
import { StaffConsentService } from './staff-consent.service';

/**
 * Chặn route chấm công khi cờ `attendance.location_consent_required` bật mà nhân viên chưa đồng ý bản chữ hiện hành. Cờ tắt: qua ngay,
 * không đọc bảng đồng ý. Chạy trước khi controller giải mã vị trí, nên chưa đồng ý thì không gọi Zalo lấy toạ độ.
 */
@Injectable()
export class LocationConsentGuard implements CanActivate {
  constructor(private readonly consent: StaffConsentService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!(await this.consent.locationConsentRequired())) return true;
    const userId = context.switchToHttp().getRequest<{ user?: JwtPayload }>().user?.sub;
    if (userId && (await this.consent.hasLocationConsent(userId))) return true;
    throw new ForbiddenException({ statusCode: 403, error: 'Forbidden', code: 'staff_consent_required', message: LOCATION_CONSENT_REQUIRED_MESSAGE });
  }
}

export const RequireLocationConsent = () => applyDecorators(UseGuards(LocationConsentGuard));
