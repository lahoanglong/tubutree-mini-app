import { Body, ConflictException, Controller, Get, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { LOCATION_CONSENT_VERSION } from './location-consent.text';
import { AcceptLocationConsentDto } from './staff-consent.dto';
import { StaffConsentService } from './staff-consent.service';

@ApiTags('staff-consent')
@Roles('STAFF', 'ADMIN')
@Controller('staff/consent')
export class StaffConsentController {
  constructor(private readonly consent: StaffConsentService) {}

  @Get('location')
  status(@CurrentUser('sub') staffId: string) {
    return this.consent.locationStatus(staffId);
  }

  @Post('location')
  accept(@CurrentUser('sub') staffId: string, @Body() dto: AcceptLocationConsentDto) {
    if (dto.textVersion !== LOCATION_CONSENT_VERSION) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'staff_consent_text_changed',
        message: 'Nội dung đồng ý vừa được cập nhật. Bạn đọc lại rồi bấm đồng ý nhé.',
      });
    }
    return this.consent.acceptLocation(staffId, dto.source ?? 'miniapp');
  }
}
