import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { B2B_GIFTING_DEFAULT_TIERS } from '@tubutree/shared-types';
import type { AddressInfo } from 'net';
import { anonymousIpTracker } from '../../common/throttle/throttle.config';
import { createValidationPipe } from '../../common/validation-pipe';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { B2bGiftingController } from './b2b-gifting.controller';
import { B2bGiftingService } from './b2b-gifting.service';

describe('POST /b2b-gifting/inquiries qua HTTP', () => {
  const cfg: Record<string, unknown> = {};
  const create = jest.fn(({ data }: { data: { discountPct: number } }) => Promise.resolve({ id: 'inq', discountPct: data.discountPct }));
  const prisma = {
    b2bInquiry: { findUnique: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0), create },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(prisma));
  let app: INestApplication;
  let base: string;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [B2bGiftingController],
      providers: [
        B2bGiftingService,
        { provide: PrismaService, useValue: prisma },
        { provide: SystemConfigService, useValue: { get: (k: string, fb: unknown) => Promise.resolve(k in cfg ? cfg[k] : fb) } },
      ],
    }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(createValidationPipe());
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });
  afterAll(() => app.close());
  beforeEach(() => {
    for (const k of Object.keys(cfg)) delete cfg[k];
    create.mockClear();
  });

  const send = (body: unknown, path = '/b2b-gifting/inquiries') =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const valid = (quantity: number) => ({ companyName: 'Lá Xanh', phone: '0901234567', quantity, source: 'web', clientKey: `k-0123456789abcdef-${quantity}`, website: '', fillMs: 9000 });

  it('cờ tắt: trả y hệt đường dẫn không tồn tại, kể cả khi thân sai (không lộ luật từng ô)', async () => {
    const unknown = (await (await send({}, '/b2b-gifting/khong-co')).json()) as { message: string };
    for (const body of [{}, valid(120)]) {
      const res = await send(body);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ ...unknown, message: unknown.message.replace('khong-co', 'inquiries') });
    }
    expect(create).not.toHaveBeenCalled();
  });

  it('cờ bật: thân sai trả 400', async () => {
    cfg['b2b.gifting_enabled'] = true;
    expect((await send({})).status).toBe(400);
  });

  it.each([
    [20, 5],
    [49, 5],
    [50, 8],
    [99, 8],
    [100, 12],
    [299, 12],
    [300, 15],
    [100_000, 15],
  ])('bảng chủ duyệt: %i phần giảm %i%%', async (quantity, pct) => {
    cfg['b2b.gifting_enabled'] = true;
    const res = await send(valid(quantity));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 'inq', discountPct: pct });
  });

  it('19 phần (ngay dưới bậc đầu): 400, không ghi', async () => {
    cfg['b2b.gifting_enabled'] = true;
    expect((await send(valid(19))).status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  it('trần 5 lần/phút đếm theo IP, bỏ qua Bearer: xoay token khách không nhân được trần', () => {
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', B2bGiftingController.prototype.submit)).toBe(5);
    expect(Reflect.getMetadata('THROTTLER:TRACKERdefault', B2bGiftingController.prototype.submit)).toBe(anonymousIpTracker);
  });

  it('migration ghi cờ TẮT và đúng bảng mặc định trong mã', () => {
    const sql = readFileSync(join(__dirname, '../../../prisma/migrations/20261223090000_b2b_gifting_inquiries/migration.sql'), 'utf8');
    expect(sql).toContain(`('b2b.gifting_enabled', 'false'::jsonb`);
    expect(sql).toContain(`('b2b.gifting_tiers', '${JSON.stringify(B2B_GIFTING_DEFAULT_TIERS)}'::jsonb`);
  });
});
