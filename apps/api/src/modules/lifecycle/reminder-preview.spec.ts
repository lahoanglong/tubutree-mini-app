import { NotFoundException } from '@nestjs/common';
import type { ReminderPreviewCounts, ReminderPreviewKey } from '@tubutree/shared-types';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { ReminderPreviewController } from './reminder-preview.controller';
import { cartSampleMinutes, earlierRuns, PREVIEW_CACHE_MS, ReminderPreviewService } from './reminder-preview.service';

const none = undefined as never;

describe('Xem trước tin nhắc: cổng và bộ nhớ đệm', () => {
  function setup() {
    const service = new ReminderPreviewService(none, none, none, none, none, none, none);
    const count = jest.spyOn(service, 'count').mockImplementation(async (key: ReminderPreviewKey) => ({ key }) as ReminderPreviewCounts);
    return { service, count, controller: new ReminderPreviewController(service) };
  }
  afterEach(() => jest.useRealTimers());

  it('chỉ ADMIN; loại tin lạ trả 404, không đếm', () => {
    const { controller, count } = setup();
    expect(Reflect.getMetadata(ROLES_KEY, ReminderPreviewController)).toEqual(['ADMIN']);
    expect(() => controller.counts('__proto__')).toThrow(NotFoundException);
    expect(count).not.toHaveBeenCalled();
  });

  it('hai lần mở cùng lúc dùng chung một lượt đếm; hết hạn nhớ mới đếm lại', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-23T03:00:00Z') });
    const { service, count } = setup();
    await Promise.all([service.counts('cart'), service.counts('cart')]);
    await service.counts('cart');
    expect(count).toHaveBeenCalledTimes(1);
    jest.setSystemTime(Date.now() + PREVIEW_CACHE_MS);
    await service.counts('cart');
    expect(count).toHaveBeenCalledTimes(2);
  });

  it('các loại đếm lần lượt; một loại lỗi không chặn loại sau và không bị nhớ', async () => {
    const { service, count } = setup();
    let running = 0;
    let peak = 0;
    count.mockImplementation(async (key) => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      if (key === 'cart') throw new Error('hỏng');
      return { key } as ReminderPreviewCounts;
    });
    const [cart, viewed] = await Promise.allSettled([service.counts('cart'), service.counts('viewed_price')]);
    expect([cart.status, viewed.status, peak]).toEqual(['rejected', 'fulfilled', 1]);
    await expect(service.counts('cart')).rejects.toThrow('hỏng');
    expect(count).toHaveBeenCalledTimes(3);
  });

  it('các lượt đã qua trong 7 ngày lấy đúng giờ VN; lượt hôm nay chỉ tính khi đã tới giờ', () => {
    const runs = (now: string) => earlierRuns(new Date(now), [9 * 60 + 30]).map((d) => d.toISOString());
    const early = runs('2026-12-23T18:00:00Z');
    expect([early.length, early[0], early[5]]).toEqual([6, '2026-12-23T02:30:00.000Z', '2026-12-18T02:30:00.000Z']);
    const late = runs('2026-12-24T03:00:00Z');
    expect([late.length, late[0], late[6]]).toEqual([7, '2026-12-24T02:30:00.000Z', '2026-12-18T02:30:00.000Z']);
  });

  it('mẫu giờ của giỏ nằm trong khung gửi, cả khung ngắn', () => {
    expect(cartSampleMinutes({ startHour: 9, endHour: 20 })).toEqual([585, 765, 945, 1125, 1199]);
    expect(cartSampleMinutes({ startHour: 9, endHour: 10 })).toEqual([585, 599]);
  });
});
