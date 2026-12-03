import { Prisma } from '@prisma/client';
import { BADGE_IDS } from '@tubutree/shared-types';
import { BadgesService } from './badges.service';
import { BADGE_RULES } from './badges';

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
