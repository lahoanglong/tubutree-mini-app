import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { STAFF_PERMISSIONS_KEY } from '../../common/staff-permissions';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { ExternalClaimsAdminController } from './external-claims-admin.controller';
import { buildReadiness, ExternalPointsReadinessService, READINESS_SYNC_STALE_MS, type ReadinessInput } from './external-points-readiness';

const NOW = new Date('2026-12-11T05:00:00Z');
const good: ReadinessInput = {
  claimEnabled: false,
  rawEarnPct: 5,
  earnPct: 5,
  pendingDays: 14,
  marketplaceOrders: 120,
  lastSyncedAt: new Date(NOW.getTime() - 3_600_000),
  reviewCount: 0,
  staffMapCount: 3,
  mssZaloEnabled: false,
  mssConfigured: false,
};
const failing = (r: ReturnType<typeof buildReadiness>) => r.checks.filter((c) => !c.ok).map((c) => c.key);

describe('buildReadiness', () => {
  it('đủ điều kiện: ready dù cờ khách đang tắt (cờ chính là công tắc Go-Live)', () => {
    const r = buildReadiness(good, NOW);
    expect(r.ready).toBe(true);
    expect(failing(r)).toEqual([]);
    expect(r.lastSyncedAt).toBe('2026-12-11T04:00:00.000Z');
  });
  it('chưa có đơn sàn nào: chặn cả hai dòng đồng bộ', () => {
    const r = buildReadiness({ ...good, marketplaceOrders: 0, lastSyncedAt: null }, NOW);
    expect(r.ready).toBe(false);
    expect(failing(r)).toEqual(['pancake_sync', 'sync_fresh']);
  });
  it('đơn sàn mới nhất cũ quá 48 giờ: chặn', () => {
    expect(buildReadiness({ ...good, lastSyncedAt: new Date(NOW.getTime() - READINESS_SYNC_STALE_MS) }, NOW).ready).toBe(true);
    const r = buildReadiness({ ...good, lastSyncedAt: new Date(NOW.getTime() - READINESS_SYNC_STALE_MS - 1) }, NOW);
    expect(failing(r)).toEqual(['sync_fresh']);
    expect(r.ready).toBe(false);
  });
  it.each([[null], ['5'], [0], [-1], [25], [Number.NaN]])('tỉ lệ admin đặt %p: chặn', (raw) => {
    expect(failing(buildReadiness({ ...good, rawEarnPct: raw }, NOW))).toEqual(['earn_pct']);
  });
  it('chưa khai báo nhân viên Pancake: chặn', () => {
    expect(buildReadiness({ ...good, staffMapCount: 0 }, NOW).ready).toBe(false);
  });
  it('còn yêu cầu chờ duyệt: báo nhưng không chặn', () => {
    const r = buildReadiness({ ...good, reviewCount: 4 }, NOW);
    expect(failing(r)).toEqual(['review_backlog']);
    expect(r.ready).toBe(true);
  });
});

describe('ExternalPointsReadinessService', () => {
  it('đọc cấu hình, đếm đơn sàn MARKETPLACE và yêu cầu REVIEW', async () => {
    const values: Record<string, unknown> = {
      'loyalty.marketplace_claim_enabled': true,
      'loyalty.marketplace_earn_pct': 3,
      'loyalty.external_pending_days': 10,
      'pancake.staff_map': { p1: 'u1', p2: 'u2', bad: 5 },
      'mss.external_points_zalo_enabled': true,
    };
    const config = { get: jest.fn(async (k: string, fb?: unknown) => (k in values ? values[k] : fb)) } as unknown as SystemConfigService;
    const aggregate = jest.fn().mockResolvedValue({ _count: { _all: 42 }, _max: { updatedAt: new Date('2026-12-11T04:30:00Z') } });
    const count = jest.fn().mockResolvedValue(2);
    const prisma = { externalOrder: { aggregate }, externalPointsClaim: { count } } as unknown as PrismaService;
    const r = await new ExternalPointsReadinessService(prisma, config).readiness(NOW);
    expect(aggregate).toHaveBeenCalledWith({ where: { source: 'MARKETPLACE' }, _count: { _all: true }, _max: { updatedAt: true } });
    expect(count).toHaveBeenCalledWith({ where: { state: 'REVIEW' } });
    expect(r).toMatchObject({ claimEnabled: true, earnPct: 3, pendingDays: 10, marketplaceOrders: 42, reviewCount: 2, staffMapCount: 2, mssZaloEnabled: true, ready: true });
    expect(JSON.stringify(r)).not.toMatch(/u1|p1/);
  });
});

describe('ExternalClaimsAdminController.readiness', () => {
  it('GET readiness, CSKH + KE_TOAN, khai báo trước :id', () => {
    const fn = ExternalClaimsAdminController.prototype.readiness;
    expect(RequestMethod[Reflect.getMetadata(METHOD_METADATA, fn)]).toBe('GET');
    expect(Reflect.getMetadata(PATH_METADATA, fn)).toBe('readiness');
    expect(Reflect.getMetadata(STAFF_PERMISSIONS_KEY, fn)).toEqual(['CSKH', 'KE_TOAN']);
    const names = Object.getOwnPropertyNames(ExternalClaimsAdminController.prototype);
    expect(names.indexOf('readiness')).toBeLessThan(names.indexOf('detail'));
  });
  it('chuyển sang service', async () => {
    const svc = { readiness: jest.fn().mockResolvedValue('ok') };
    await expect(new ExternalClaimsAdminController({} as never, {} as never, {} as never, svc as never).readiness()).resolves.toBe('ok');
  });
});
