import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { GameGiftService } from './game-gift.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';

const config = {
  get: async <T>(_k: string, fb?: T): Promise<T> => fb as T,
} as unknown as SystemConfigService;

function setup(opts: {
  me?: Record<string, unknown> | null;
  referees?: unknown[];
  giftCreate?: () => unknown;
  decCount?: number;
  recipient?: Record<string, unknown> | null;
} = {}) {
  const user = {
    findUnique: jest.fn().mockResolvedValue(opts.me ?? { referredById: 'r0' }),
    findMany: jest.fn().mockResolvedValue(opts.referees ?? [{ id: 'friend1', fullName: 'Trần Bình' }]),
  };
  const waterGift = {
    create: jest.fn().mockImplementation(async () => (opts.giftCreate ? opts.giftCreate() : {})),
    findMany: jest.fn().mockResolvedValue([]),
  };
  const gameProfile = {
    updateMany: jest.fn().mockResolvedValue({ count: opts.decCount ?? 1 }),
    findUnique: jest.fn().mockResolvedValue(opts.recipient ?? { totalSeeds: 50 }),
    upsert: jest.fn().mockResolvedValue({}),
  };
  const executeRaw = jest.fn().mockResolvedValue(1);
  const transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>, _options?: unknown) => cb(prisma));
  const prisma = {
    user,
    waterGift,
    gameProfile,
    $executeRaw: executeRaw,
    // Truyền thẳng: hành vi rollback thật được chứng minh ở game-gift.service.tx.spec.ts (fake DB có rollback).
    $transaction: transaction,
  } as unknown as PrismaService;
  const notify = jest.fn().mockResolvedValue(undefined);
  const notifications = { notify, notifySafe: notify } as unknown as NotificationsService;
  return { svc: new GameGiftService(prisma, config, notifications), user, waterGift, gameProfile, notify, executeRaw, transaction };
}

describe('GameGiftService.giftWater', () => {
  it('tự tặng cho mình → BadRequest', async () => {
    const { svc } = setup();
    await expect(svc.giftWater('u1', 'u1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('người nhận không phải bạn bè → BadRequest', async () => {
    const { svc } = setup({ me: { referredById: null }, referees: [] });
    await expect(svc.giftWater('u1', 'stranger')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('bạn bè + đủ 💧 → tạo gift, trừ tank người gửi, cộng tank người nhận ATOMIC (increment)', async () => {
    const { svc, waterGift, gameProfile, notify } = setup();
    const r = await svc.giftWater('u1', 'friend1');
    expect(r).toEqual({ amount: 10, recipientId: 'friend1' });
    expect(waterGift.create).toHaveBeenCalled();
    expect(gameProfile.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'u1', totalSeeds: { gte: 10 } } }),
    );
    // Cộng ATOMIC qua upsert increment (chống lost-update khi 2 người tặng cùng lúc),
    // KHÔNG set giá trị tuyệt đối đọc-ngoài-tx như trước.
    const upsertArg = gameProfile.upsert.mock.calls[0][0];
    expect(upsertArg.update.totalSeeds).toEqual({ increment: 10 });
    // Hồ sơ người nhận tạo từ quà bạn bè cũng có ecoImpact theo thang (trước đây thiếu hẳn).
    expect(upsertArg.create.ecoImpact).toEqual(expect.objectContaining({ progress: 0, target: 60, treesPlanted: 0 }));
    expect(notify).toHaveBeenCalledWith('friend1', 'GAME_WATER_GIFT', expect.any(Object));
  });

  it('tx có hạn dài hơn mặc định 5 giây: chờ khoá dòng users của checkout/spin tính vào hạn, quá hạn là P2028 → 503 thử lại', async () => {
    const { svc, transaction } = setup();
    await svc.giftWater('u1', 'friend1');
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), { timeout: 15_000, maxWait: 10_000 });
  });

  it('người nhận là người đã mời mình (referrer) → cũng hợp lệ', async () => {
    const { svc } = setup({ me: { referredById: 'r0' }, referees: [] });
    const r = await svc.giftWater('u1', 'r0');
    expect(r.recipientId).toBe('r0');
  });

  it('đã tặng hôm nay (unique P2002 vi phạm) → BadRequest, không trừ/cộng gì', async () => {
    const { svc, gameProfile, notify } = setup({
      giftCreate: () => {
        throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
      },
    });
    await expect(svc.giftWater('u1', 'friend1')).rejects.toMatchObject({
      message: 'Hôm nay bạn đã tặng nước cho người này rồi 🌿',
    });
    await expect(svc.giftWater('u1', 'friend1')).rejects.toBeInstanceOf(BadRequestException);
    expect(gameProfile.updateMany).not.toHaveBeenCalled();
    expect(gameProfile.upsert).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('lỗi tạo gift không phải unique → ném nguyên văn, KHÔNG gắn nhãn "đã tặng"', async () => {
    const boom = new Error('connection reset');
    const { svc } = setup({
      giftCreate: () => {
        throw boom;
      },
    });
    await expect(svc.giftWater('u1', 'friend1')).rejects.toBe(boom);
  });

  it('không đủ 💧 → BadRequest giữ nguyên lời, không báo (gift và phần đã cộng huỷ theo tx)', async () => {
    const { svc, notify } = setup({ decCount: 0 });
    await expect(svc.giftWater('u1', 'friend1')).rejects.toMatchObject({ message: 'Cần 10💧 để tặng nước.' });
    expect(notify).not.toHaveBeenCalled();
  });

  it('cộng tank người nhận có cap tank_capacity (increment vượt cap → clamp qua updateMany guard)', async () => {
    const { svc, gameProfile, executeRaw } = setup({ recipient: { totalSeeds: 995 } });
    // Mô phỏng increment atomic thật trong DB: 995 + 10 = 1005 (vượt cap mặc định 1000).
    (gameProfile.upsert as jest.Mock).mockResolvedValue({ totalSeeds: 1005 });
    await svc.giftWater('u1', 'friend1');
    expect(gameProfile.upsert.mock.calls[0][0].update.totalSeeds).toEqual({ increment: 10 });
    // Clamp guarded (totalSeeds > cap) thay vì set tuyệt đối không điều kiện — không đè mất phần
    // cộng của thao tác khác diễn ra giữa lúc đọc `upserted` và lúc clamp.
    // Giữ phần đã vượt sẵn từ nước theo đơn: đích = max(cap, tổng trước lượt này) nên chỉ cắt phần vừa cộng.
    const [, cap, added, userId, capAgain] = executeRaw.mock.calls[0];
    expect([cap, added, userId, capAgain]).toEqual([1000, 10, 'friend1', 1000]);
  });
});

describe('GameGiftService.getFriends', () => {
  it('liệt kê bạn bè (mời + được mời) + cờ đã tặng hôm nay', async () => {
    const { svc, waterGift } = setup({
      me: { referredById: 'r0' },
      referees: [{ id: 'friend1', fullName: 'Trần Bình' }],
    });
    (waterGift.findMany as jest.Mock).mockResolvedValue([{ recipientId: 'friend1' }]);
    const friends = await svc.getFriends('u1');
    const f1 = friends.find((f) => f.id === 'friend1')!;
    expect(f1.nickname).toBe('Bình***');
    expect(f1.giftedToday).toBe(true);
  });
});

// C-040: đặc tả che tên `maskName` (cùng bảng ca ở game, game-gift, game-season).
const MASK_NAME_CASES: [string, string | null, string][] = [
  ['null -> mặc định', null, 'Bạn Tubu'],
  ['rỗng -> mặc định', '', 'Bạn Tubu'],
  ['chỉ khoảng trắng -> mặc định', '   ', 'Bạn Tubu'],
  ['một từ', 'Long', 'Long***'],
  ['nhiều từ -> từ cuối', 'Lã Hoàng Long', 'Long***'],
  ['thừa khoảng trắng đầu/cuối', '  Nguyễn An  ', 'An***'],
  ['hai dấu cách liền nhau', 'Lã  Long', 'Long***'],
  ['tab giữa tên -> tách như dấu cách', 'Lã\tLong', 'Long***'],
  ['nbsp giữa tên -> tách như dấu cách', 'Lã\u00a0Long', 'Long***'],
  ['khoảng trắng rộng 0 -> tách, không lộ họ tên', 'Nguyễn\u200bThị\u200bLan', 'Lan***'],
  ['toàn emoji -> mặc định', '🌸🌸', 'Bạn Tubu'],
  ['chỉ có phần trong ngoặc -> mặc định', '(Mẹ Bin)', 'Bạn Tubu'],
  ['số điện thoại -> mặc định, không in số', '0912345678', 'Bạn Tubu'],
  ['email -> mặc định, không in địa chỉ', 'an@mail.com', 'Bạn Tubu'],
];

describe('GameGiftService.getFriends — che tên (đặc tả maskName, C-040)', () => {
  it.each(MASK_NAME_CASES)('%s', async (_label, fullName, expected) => {
    const { svc } = setup({ me: { referredById: null }, referees: [{ id: 'friend1', fullName }] });
    const friends = await svc.getFriends('u1');
    expect(friends.find((f) => f.id === 'friend1')?.nickname).toBe(expected);
  });
});
