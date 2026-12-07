import { Prisma } from '@prisma/client';
import { BADGE_IDS } from '@tubutree/shared-types';
import { BadgesService } from './badges.service';
import { BADGE_RULES, grantBadgeSql } from './badges';

function makeService(exec: (call: number) => Promise<number>) {
  let n = 0;
  const prisma = { $executeRaw: jest.fn(() => exec(n++)) };
  const service = new BadgesService(prisma as never, {} as never);
  return { service, prisma };
}

describe('BADGE_RULES null userId', () => {
  it('PHOTO_REVIEW bỏ đánh giá nhập từ sàn (userId null)', () => {
    expect(BADGE_RULES.PHOTO_REVIEW(Prisma.empty).sql).toContain('v."userId" IS NOT NULL');
  });
});

describe('PHOTO_REVIEW: cùng điều kiện đánh giá ảnh với nhiệm vụ REVIEW_3', () => {
  const sql = () => BADGE_RULES.PHOTO_REVIEW(Prisma.empty).sql;

  it('đánh giá ảnh đang chờ duyệt / bị ẩn khỏi hàng chờ không tính: photoQueuedAt null hoặc đã approvedAt', () => {
    expect(sql()).toMatch(/photoQueuedAt" IS NULL OR v\."approvedAt" IS NOT NULL/);
    expect(sql()).toContain('v."isVisible" = true');
  });

  it('sản phẩm đã có dòng trả được duyệt trên đơn của đánh giá thì không tính', () => {
    expect(sql()).toContain('NOT EXISTS');
    expect(sql()).toContain('return_request_items');
    expect(sql()).toContain("rr.status = 'APPROVED'");
  });
});

describe('grantBadgeSql: chốt chặn null chung cho cả 8 huy hiệu', () => {
  it.each(BADGE_IDS)('%s: lớp ngoài lọc userId null, kể cả khi rule bên trong sót', (badge) => {
    const sql = grantBadgeSql(badge, null, new Date('2026-12-03T00:00:00Z')).sql;
    expect(sql).toContain('WHERE q."userId" IS NOT NULL');
    expect(sql.lastIndexOf('WHERE q."userId" IS NOT NULL')).toBeGreaterThan(sql.indexOf(') q'));
  });
});

describe('BadgesService.award', () => {
  it('một huy hiệu lỗi không chặn các huy hiệu còn lại', async () => {
    const { service, prisma } = makeService(async (i) => {
      if (i === BADGE_IDS.indexOf('PHOTO_REVIEW')) throw new Error('23502 null userId');
      return 1;
    });
    const added = await service.award(null);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(BADGE_IDS.length);
    expect(added.PHOTO_REVIEW).toBe(0);
    expect(added.INVITE_1).toBe(1);
    expect(added.FIRST_ORDER).toBe(1);
  });
});
