import { MINI_GAME_IDS, isMiniArcadeGameId, type MiniGameId } from '@tubutree/shared-types';
import type { PrismaService } from '../../../prisma/prisma.service';
import { GameMiniContentService } from './game-mini-content.service';

const item = (game: MiniGameId, id: string, productSlug: string | null = null, payload: unknown = { bin: 'recycle' }) => ({
  id, game, payload, explanation: 'giải thích', sourceUrl: 'https://nguon.test', productSlug,
});

function setup(items: ReturnType<typeof item>[]) {
  const gameContentItemFindMany = jest.fn().mockResolvedValue(items);
  const gameQuizFindMany = jest.fn().mockResolvedValue([]);
  const productFindMany = jest.fn().mockResolvedValue([]);
  const prisma = {
    gameContentItem: { findMany: gameContentItemFindMany },
    gameQuiz: { findMany: gameQuizFindMany },
    product: { findMany: productFindMany },
  } as unknown as PrismaService;
  return { svc: new GameMiniContentService(prisma), gameContentItemFindMany, gameQuizFindMany, productFindMany };
}

describe('GameMiniContentService.pools: gom kho nhiều game (P-T-283, hết N+1 của GET /game/mini/today)', () => {
  it('nhiều game đọc DB: đúng MỘT truy vấn nội dung, MỘT truy vấn câu đố cũ, MỘT truy vấn sản phẩm', async () => {
    const m = setup([item('sort', 's1', 'sp-a'), item('sort', 's2', 'sp-b'), item('match', 'm1', 'sp-a')]);
    const out = await m.svc.pools(['sort', 'match', 'daily_quiz'], '2026-12-06');
    expect(m.gameContentItemFindMany).toHaveBeenCalledTimes(1);
    expect(m.gameContentItemFindMany.mock.calls[0]![0].where).toEqual({ game: { in: ['sort', 'match', 'daily_quiz'] }, active: true });
    expect(m.gameQuizFindMany).toHaveBeenCalledTimes(1);
    expect(m.productFindMany).toHaveBeenCalledTimes(1);
    expect([...out.keys()].sort()).toEqual(['daily_quiz', 'match', 'sort']);
  });

  it('dòng nội dung chia đúng về từng game', async () => {
    const m = setup([item('sort', 's1'), item('sort', 's2'), item('match', 'm1')]);
    const out = await m.svc.pools(['sort', 'match'], '2026-12-06');
    expect(out.get('sort')!.rows.map((r) => r.id)).toEqual(['s1', 's2']);
    expect(out.get('match')!.rows.map((r) => r.id)).toEqual(['m1']);
  });

  it('chỉ game thao tác (arcade): không đọc DB nào, luôn đủ nội dung', async () => {
    const m = setup([]);
    const arcade = MINI_GAME_IDS.find((g) => isMiniArcadeGameId(g))!;
    const out = await m.svc.pools([arcade], '2026-12-06');
    expect(out.get(arcade)).toMatchObject({ usableCount: 1, available: true });
    expect(m.gameContentItemFindMany).not.toHaveBeenCalled();
    expect(m.productFindMany).not.toHaveBeenCalled();
  });

  it('pool đơn lẻ giữ kết quả như pools([game]) và cũng chỉ đọc một lần mỗi loại', async () => {
    const m = setup([item('sort', 's1')]);
    const single = await m.svc.pool('sort', '2026-12-06');
    expect(single.rows.map((r) => r.id)).toEqual(['s1']);
    expect(m.gameContentItemFindMany).toHaveBeenCalledTimes(1);
    expect(m.gameContentItemFindMany.mock.calls[0]![0].where).toEqual({ game: { in: ['sort'] }, active: true });
  });

  it('không có nội dung nào: kho rỗng, không đủ để hiện, không lỗi', async () => {
    const m = setup([]);
    const out = await m.svc.pools(['sort'], '2026-12-06');
    expect(out.get('sort')).toMatchObject({ rows: [], available: false, usableCount: 0 });
  });

  it('game lặp trong danh sách chỉ đọc một lần', async () => {
    const m = setup([item('sort', 's1')]);
    await m.svc.pools(['sort', 'sort'], '2026-12-06');
    expect(m.gameContentItemFindMany.mock.calls[0]![0].where.game).toEqual({ in: ['sort'] });
  });
});
