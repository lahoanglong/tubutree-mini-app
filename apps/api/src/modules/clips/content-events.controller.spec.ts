import 'reflect-metadata';
import { GUARDS_METADATA, HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { THROTTLER_LIMIT, THROTTLER_TTL } from '@nestjs/throttler/dist/throttler.constants';
import { ValidationPipe } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { STAFF_PERMISSIONS_KEY } from '../../common/staff-permissions';
import { OptionalJwtAuthGuard } from '../../common/guards/optional-jwt-auth.guard';
import { ContentEventsController, ContentStatsController } from './content-events.controller';
import type { ContentEventsService } from './content-events.service';
import { ContentEventDto, ContentStatsQuery } from './dto/content-event.dto';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const asBody = (metatype: new () => object, value: Record<string, unknown>) => pipe.transform(value, { type: 'body', metatype, data: undefined });
const asQuery = (value: Record<string, unknown>) => pipe.transform(value, { type: 'query', metatype: ContentStatsQuery, data: undefined });

const GOOD = { kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: 'v1', sessionId: 'sess-12345678', platform: 'web' };

describe('POST /content-events', () => {
  const handler = ContentEventsController.prototype.record;

  it('công khai, Bearer tuỳ chọn, 60 lần mỗi phút, trả 204', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler)).toBe(true);
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([OptionalJwtAuthGuard]);
    expect(Reflect.getMetadata(`${THROTTLER_LIMIT}default`, handler)).toBe(60);
    expect(Reflect.getMetadata(`${THROTTLER_TTL}default`, handler)).toBe(60_000);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(204);
  });

  it('gắn userId từ JWT, khách thì null', async () => {
    const record = jest.fn().mockResolvedValue(undefined);
    const ctrl = new ContentEventsController({ record } as unknown as ContentEventsService);
    await ctrl.record({ sub: 'u1', role: 'CUSTOMER' } as never, GOOD as never);
    await ctrl.record(undefined, GOOD as never);
    expect(record.mock.calls.map((c) => c[1])).toEqual(['u1', null]);
  });

  it('nhận body đúng khuôn', async () => {
    await expect(asBody(ContentEventDto, GOOD)).resolves.toMatchObject(GOOD);
  });

  it.each([
    ['kind lạ', { kind: 'HOVER' }],
    ['contentType lạ', { contentType: 'PRODUCT' }],
    ['contentId quá dài', { contentId: 'x'.repeat(65) }],
    ['sessionId quá ngắn', { sessionId: 'abc' }],
    ['sessionId có ký tự lạ', { sessionId: 'sess 12345678!' }],
    ['platform lạ', { platform: 'ios' }],
    ['trường thừa', { userId: 'u2' }],
  ])('từ chối %s', async (_n, patch) => {
    await expect(asBody(ContentEventDto, { ...GOOD, ...patch })).rejects.toBeDefined();
  });
});

describe('GET /admin/content-stats', () => {
  it('chỉ ADMIN và STAFF nhóm MARKETING', () => {
    expect(Reflect.getMetadata('roles', ContentStatsController)).toEqual(['ADMIN']);
    expect(Reflect.getMetadata(STAFF_PERMISSIONS_KEY, ContentStatsController)).toEqual(['MARKETING']);
  });

  it('chuyển from/to cho dịch vụ', async () => {
    const stats = jest.fn().mockResolvedValue({ items: [] });
    await new ContentStatsController({ stats } as unknown as ContentEventsService).stats({ from: '2026-11-01', to: '2026-11-30' });
    expect(stats).toHaveBeenCalledWith('2026-11-01', '2026-11-30');
  });

  it('truy vấn: ngày đúng khuôn YYYY-MM-DD, sai thì từ chối', async () => {
    await expect(asQuery({ from: '2026-11-01', to: '2026-11-30' })).resolves.toBeDefined();
    await expect(asQuery({})).resolves.toBeDefined();
    await expect(asQuery({ from: '01/11/2026' })).rejects.toBeDefined();
  });
});
