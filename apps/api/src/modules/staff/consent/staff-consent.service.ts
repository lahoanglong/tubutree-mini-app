import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { ATTENDANCE_LOCATION_CONSENT_KEY } from '../../system-config/attendance-location-consent';
import { LOCATION_CONSENT_TEXT, LOCATION_CONSENT_VERSION } from './location-consent.text';

export const CONSENT_SOURCES = ['miniapp', 'web'] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];

@Injectable()
export class StaffConsentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  /** Chỉ boolean true thật mới bật; mọi giá trị khác (thiếu, chuỗi, số) là tắt. */
  async locationConsentRequired(): Promise<boolean> {
    return (await this.config.get<unknown>(ATTENDANCE_LOCATION_CONSENT_KEY, false)) === true;
  }

  async hasLocationConsent(userId: string): Promise<boolean> {
    const row = await this.prisma.staffConsent.findUnique({
      where: { userId_kind_textVersion: { userId, kind: 'LOCATION', textVersion: LOCATION_CONSENT_VERSION } },
      select: { id: true },
    });
    return row !== null;
  }

  async locationStatus(userId: string) {
    const [required, row] = await Promise.all([
      this.locationConsentRequired(),
      this.prisma.staffConsent.findUnique({
        where: { userId_kind_textVersion: { userId, kind: 'LOCATION', textVersion: LOCATION_CONSENT_VERSION } },
        select: { acceptedAt: true },
      }),
    ]);
    return {
      required,
      accepted: row !== null,
      acceptedAt: row?.acceptedAt ?? null,
      textVersion: LOCATION_CONSENT_VERSION,
      text: LOCATION_CONSENT_TEXT,
    };
  }

  /** Ghi một lần cho mỗi (người, loại, phiên bản chữ); bấm lại không đổi mốc đồng ý đầu tiên. */
  async acceptLocation(userId: string, source: ConsentSource) {
    await this.prisma.staffConsent.upsert({
      where: { userId_kind_textVersion: { userId, kind: 'LOCATION', textVersion: LOCATION_CONSENT_VERSION } },
      update: {},
      create: { userId, kind: 'LOCATION', textVersion: LOCATION_CONSENT_VERSION, source },
    });
    return this.locationStatus(userId);
  }
}
