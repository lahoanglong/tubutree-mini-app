import { Injectable } from '@nestjs/common';
import { shownVariationImage } from '../../common/public-image';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { EVENT_WHEEL_ENABLED_KEY } from './event-wheel.rules';

/** Thẻ chia sẻ một lượt trúng: chỉ thông tin của quà và sự kiện, không có gì của khách (id, SĐT, tên). */
export interface WheelShareCard {
  prize: string;
  themeKey: string;
  eventTitle: string;
  /** Ảnh quà hiện vật (biến thể, rồi ảnh đầu sản phẩm), thiếu thì ảnh sự kiện; chỉ https. null = trang dùng ảnh mặc định. */
  image: string | null;
}

/** Mã lượt quay là cuid: khuôn chặt để chuỗi lạ trong link chia sẻ không chạm DB. */
const SPIN_ID = /^[a-z0-9]{20,40}$/;
/** Tách hàm riêng: khuôn 40 ký tự là của mã lượt, không phải của slug (slug theo trần DTO 120, chỉ so khớp với slug của sự kiện). */
const isSpinId = (spinId: string) => SPIN_ID.test(spinId);

const https = (url: string | null | undefined) => (url && /^https:\/\//.test(url) ? url : null);

@Injectable()
export class EventWheelShareService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  /** null khi cờ tắt, mã sai khuôn, không có lượt, lượt thuộc sự kiện khác, hay là lượt quay thêm (không phải quà để khoe). */
  async card(slug: string, spinId: string): Promise<WheelShareCard | null> {
    if (!isSpinId(spinId)) return null;
    if ((await this.config.get<unknown>(EVENT_WHEEL_ENABLED_KEY, false)) !== true) return null;
    const spin = await this.prisma.seasonalEventSpin.findUnique({
      where: { id: spinId },
      select: { eventId: true, prizeId: true, prizeLabel: true, prizeType: true },
    });
    if (!spin || spin.prizeType === 'EXTRA_SPIN' || spin.prizeType === 'NONE') return null;
    const event = await this.prisma.seasonalEvent.findUnique({
      where: { id: spin.eventId },
      select: { slug: true, title: true, themeKey: true, bannerImage: true },
    });
    if (!event || event.slug !== slug) return null;
    let image: string | null = null;
    if (spin.prizeType === 'PHYSICAL_GIFT') {
      const prize = await this.prisma.seasonalEventPrize.findUnique({ where: { id: spin.prizeId }, select: { variationId: true } });
      if (prize?.variationId) {
        const v = await this.prisma.variation.findUnique({
          where: { id: prize.variationId },
          select: { imageUrl: true, product: { select: { images: true } } },
        });
        image = https(shownVariationImage(v?.imageUrl, v?.product.images)) ?? https(v?.product.images[0]);
      }
    }
    return { prize: spin.prizeLabel, themeKey: event.themeKey, eventTitle: event.title, image: image ?? https(event.bannerImage) };
  }
}
