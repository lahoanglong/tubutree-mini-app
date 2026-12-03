import { ConflictException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RemoveReviewImageDto, RestoreReviewImageDto } from './review-image-moderation.controller';
import {
  REVIEW_IMAGE_REMOVE_ACTION,
  REVIEW_IMAGE_RESTORE_ACTION,
  ReviewImageModerationService,
  activeRemovals,
  reviewIdsWithRemovals,
  suspectReviewIds,
} from './review-image-moderation';

interface Row {
  images: string[];
  imageVersions: string[];
  productId: string;
  source?: string;
}
interface AuditRow {
  id: string;
  action: string;
  targetIds: string[];
  payload: Record<string, unknown>;
  createdAt: Date;
}

/** Prisma giả đủ cho hai thao tác: một dòng đánh giá khoá FOR UPDATE, sổ thao tác trong bộ nhớ, `$transaction` chạy tuần tự. */
function fake(row: Row | null, audits: AuditRow[] = []) {
  const state = { row: row ? { ...row } : null, audits: [...audits], updates: [] as string[][] };
  let seq = 0;
  const tx = {
    $queryRaw: jest.fn(async () => (state.row ? [{ ...state.row }] : [])),
    review: {
      update: jest.fn(async ({ data }: { data: { images: string[] } }) => {
        state.updates.push(data.images);
        state.row!.images = data.images;
        state.row!.imageVersions = data.images.map((i) => (i.startsWith('data:') ? `md5${i.length}` : i));
      }),
    },
    adminAuditLog: {
      create: jest.fn(async ({ data }: { data: Omit<AuditRow, 'id' | 'createdAt'> }) => {
        const r = { ...data, id: `a${++seq}`, createdAt: new Date('2026-12-03T10:00:00Z') } as AuditRow;
        state.audits.push(r);
        return { id: r.id };
      }),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => state.audits.find((a) => a.id === where.id) ?? null),
      findFirst: jest.fn(async ({ where }: { where: { action: string; targetIds: { has: string }; payload: { equals: string } } }) =>
        state.audits.find((a) => a.action === where.action && a.targetIds.includes(where.targetIds.has) && a.payload.restoresAuditId === where.payload.equals) ?? null,
      ),
    },
  };
  const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  return { svc: new ReviewImageModerationService(prisma as never), state, tx };
}

const URLS = ['https://img/a.jpg', 'https://img/b.jpg', 'https://img/c.jpg'];
const row = (): Row => ({ images: [...URLS], imageVersions: [...URLS], productId: 'p1', source: 'SHOPEE' });

describe('ReviewImageModerationService.remove', () => {
  it('gỡ đúng MỘT ảnh theo vị trí + dấu, giữ các ảnh khác, ghi sổ kèm nguyên ảnh để hoàn tác', async () => {
    const { svc, state } = fake(row());
    const res = await svc.remove('admin-1', 'r1', 1, URLS[1]!, '  ảnh của sản phẩm khác  ');
    expect(res).toEqual({ ok: true, auditId: 'a1', remaining: 2 });
    expect(state.row!.images).toEqual([URLS[0], URLS[2]]);
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]).toMatchObject({
      actorId: 'admin-1',
      action: REVIEW_IMAGE_REMOVE_ACTION,
      targetType: 'REVIEW',
      targetIds: ['r1'],
      payload: { reviewId: 'r1', productId: 'p1', index: 1, key: URLS[1], image: URLS[1], reason: 'ảnh của sản phẩm khác' },
    });
  });

  it('dấu không khớp (ảnh vừa đổi/đã bị gỡ bởi admin khác) → 409, không đổi gì, không ghi sổ', async () => {
    const { svc, state } = fake(row());
    await expect(svc.remove('a', 'r1', 1, URLS[2]!)).rejects.toBeInstanceOf(ConflictException);
    expect(state.row!.images).toEqual(URLS);
    expect(state.audits).toHaveLength(0);
    expect(state.updates).toHaveLength(0);
  });

  it('vị trí ngoài mảng, âm hoặc không nguyên → 409', async () => {
    const { svc, state } = fake(row());
    for (const i of [3, -1, 1.5, 999]) await expect(svc.remove('a', 'r1', i, 'x')).rejects.toBeInstanceOf(ConflictException);
    expect(state.audits).toHaveLength(0);
  });

  it('đánh giá không tồn tại → 404', async () => {
    const { svc } = fake(null);
    await expect(svc.remove('a', 'nope', 0, 'x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('đọc dòng bằng FOR UPDATE trong transaction (tránh gỡ chồng nhau)', async () => {
    const { svc, tx } = fake(row());
    await svc.remove('a', 'r1', 0, URLS[0]!);
    const sql = (tx.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray])[0].join('?');
    expect(sql).toContain('FOR UPDATE');
  });

  it('gỡ ảnh cuối cùng: đánh giá còn nguyên (chỉ images rỗng); lý do rỗng/khoảng trắng lưu null', async () => {
    const one = fake({ images: ['https://img/z.jpg'], imageVersions: ['https://img/z.jpg'], productId: 'p1' });
    await one.svc.remove('a', 'r1', 0, 'https://img/z.jpg', '   ');
    expect(one.state.row!.images).toEqual([]);
    expect(one.state.audits[0]!.payload.reason).toBeNull();
  });

  it('ảnh tải lên (base64) được giữ nguyên chuỗi trong sổ, khớp theo dấu md5 chứ không theo nội dung', async () => {
    const data = 'data:image/png;base64,AAAA';
    const { svc, state } = fake({ images: [data, URLS[0]!], imageVersions: ['md5abc1234', URLS[0]!], productId: 'p1' });
    await expect(svc.remove('a', 'r1', 0, data)).rejects.toBeInstanceOf(ConflictException);
    await svc.remove('a', 'r1', 0, 'md5abc1234');
    expect(state.audits[0]!.payload.image).toBe(data);
  });
});

describe('ReviewImageModerationService.restore', () => {
  it('gỡ rồi khôi phục: ảnh về đúng vị trí cũ, sổ có dòng RESTORE trỏ về dòng REMOVE', async () => {
    const { svc, state } = fake(row());
    const { auditId } = await svc.remove('admin-1', 'r1', 1, URLS[1]!);
    const res = await svc.restore('admin-2', 'r1', auditId);
    expect(res).toEqual({ ok: true, images: 3 });
    expect(state.row!.images).toEqual(URLS);
    expect(state.audits[1]).toMatchObject({ actorId: 'admin-2', action: REVIEW_IMAGE_RESTORE_ACTION, targetIds: ['r1'], payload: { reviewId: 'r1', restoresAuditId: auditId } });
  });

  it('mỗi lần gỡ chỉ khôi phục được MỘT lần (bấm đúp, hai admin cùng lúc)', async () => {
    const { svc, state } = fake(row());
    const { auditId } = await svc.remove('a', 'r1', 0, URLS[0]!);
    await svc.restore('a', 'r1', auditId);
    await expect(svc.restore('a', 'r1', auditId)).rejects.toThrow('đã được khôi phục');
    expect(state.row!.images).toEqual(URLS);
    expect(state.audits.filter((a) => a.action === REVIEW_IMAGE_RESTORE_ACTION)).toHaveLength(1);
  });

  it('vị trí cũ vượt độ dài hiện tại (các ảnh khác đã đổi) thì thêm vào cuối, không văng lỗi', async () => {
    const { svc, state } = fake(row());
    const { auditId } = await svc.remove('a', 'r1', 2, URLS[2]!);
    state.row!.images = [URLS[0]!];
    await svc.restore('a', 'r1', auditId);
    expect(state.row!.images).toEqual([URLS[0], URLS[2]]);
  });

  it('đánh giá đang có sẵn đúng ảnh đó thì 409, không nhân đôi', async () => {
    const { svc, state } = fake(row());
    const { auditId } = await svc.remove('a', 'r1', 0, URLS[0]!);
    state.row!.images = [...URLS];
    await expect(svc.restore('a', 'r1', auditId)).rejects.toBeInstanceOf(ConflictException);
    expect(state.row!.images).toEqual(URLS);
  });

  it('mã sổ không phải lần gỡ, thuộc đánh giá khác, hay không tồn tại → 404 (không khôi phục ảnh của đánh giá khác)', async () => {
    const other: AuditRow = { id: 'x1', action: REVIEW_IMAGE_REMOVE_ACTION, targetIds: ['other'], payload: { reviewId: 'other', image: 'https://img/o.jpg', index: 0 }, createdAt: new Date() };
    const restoreRow: AuditRow = { id: 'x2', action: REVIEW_IMAGE_RESTORE_ACTION, targetIds: ['r1'], payload: { reviewId: 'r1', restoresAuditId: 'x1' }, createdAt: new Date() };
    const { svc, state } = fake(row(), [other, restoreRow]);
    for (const id of ['x1', 'x2', 'missing']) await expect(svc.restore('a', 'r1', id)).rejects.toBeInstanceOf(NotFoundException);
    expect(state.row!.images).toEqual(URLS);
  });

  it('đánh giá đã bị xoá → 404', async () => {
    const { svc } = fake(null);
    await expect(svc.restore('a', 'gone', 'a1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('đánh giá của khách trong app đã đủ 5 ảnh (khách sửa sau khi gỡ) thì không khôi phục thêm, không vượt trần', async () => {
    const five = ['c', 'd', 'e', 'f', 'g'].map((x) => `https://img/${x}.jpg`);
    const { svc, state } = fake({ images: [URLS[0]!, URLS[1]!], imageVersions: [URLS[0]!, URLS[1]!], productId: 'p1', source: 'APP' });
    const { auditId } = await svc.remove('a', 'r1', 1, URLS[1]!);
    state.row!.images = five;
    await expect(svc.restore('a', 'r1', auditId)).rejects.toThrow('đã đủ 5 ảnh');
    expect(state.row!.images).toEqual(five);
  });

  it('đánh giá nhập từ sàn không bị trần 5 ảnh', async () => {
    const five = ['c', 'd', 'e', 'f', 'g'].map((x) => `https://img/${x}.jpg`);
    const { svc, state } = fake(row());
    const { auditId } = await svc.remove('a', 'r1', 1, URLS[1]!);
    state.row!.images = [...five, 'https://img/h.jpg'];
    await svc.restore('a', 'r1', auditId);
    expect(state.row!.images).toHaveLength(7);
  });
});

describe('activeRemovals / reviewIdsWithRemovals (đọc bằng SQL, không kéo ảnh base64 về)', () => {
  const at = new Date('2026-12-03T10:00:00Z');
  const db = (rows: unknown[]) => {
    const q = jest.fn().mockResolvedValue(rows);
    return { db: { $queryRaw: q } as never, q };
  };
  const sqlOf = (q: jest.Mock, n = 0) => (q.mock.calls[n] as unknown as [{ strings?: readonly string[] } | TemplateStringsArray])[0];
  const text = (q: jest.Mock) => {
    const call = q.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    return [call[0].join('?'), ...call.slice(1).map((v) => (v && typeof v === 'object' && 'strings' in v ? (v as { strings: string[] }).strings.join('?') : ''))].join(' ');
  };

  it('gom theo đánh giá; thumbnail chỉ cho link https; lý do null giữ null', async () => {
    const { db: d } = db([
      { id: 'a1', at, reviewId: 'r1', reason: 'sai', preview: 'https://img/a.jpg' },
      { id: 'a4', at, reviewId: 'r2', reason: null, preview: null },
      { id: 'a5', at, reviewId: 'r3', reason: null, preview: 'http://img/insecure.jpg' },
    ]);
    const m = await activeRemovals(d, ['r1', 'r2', 'r3']);
    expect(m.get('r1')).toEqual([{ auditId: 'a1', at: at.toISOString(), reason: 'sai', preview: 'https://img/a.jpg' }]);
    expect(m.get('r2')![0]!.preview).toBeNull();
    expect(m.get('r3')![0]!.preview).toBeNull(); // không https thì bỏ, dù SQL đã lọc
  });

  it('SQL chỉ chọn id/lý do/link https (không chọn payload nguyên), loại dòng đã khôi phục, giới hạn theo id và có LIMIT', async () => {
    const { db: d, q } = db([]);
    await activeRemovals(d, ['r1', 'r2']);
    const sql = text(q);
    expect(sql).toContain("a.\"payload\"->>'reviewId'");
    expect(sql).toContain("LIKE 'https://%'");
    expect(sql).not.toMatch(/SELECT\s+a\."payload"\s/);
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('restoresAuditId');
    expect(sql).toContain('&&');
    expect(sql).toContain('LIMIT');
  });

  it('không có id thì không đọc sổ', async () => {
    const { db: d, q } = db([]);
    expect((await activeRemovals(d, [])).size).toBe(0);
    expect(q).not.toHaveBeenCalled();
    void sqlOf;
  });

  it('reviewIdsWithRemovals: trả id đánh giá còn ảnh đã gỡ chưa khôi phục (DISTINCT, loại đã khôi phục)', async () => {
    const { db: d, q } = db([{ reviewId: 'r1' }, { reviewId: 'r7' }]);
    expect(await reviewIdsWithRemovals(d)).toEqual(['r1', 'r7']);
    const sql = text(q);
    expect(sql).toContain('DISTINCT');
    expect(sql).toContain('NOT EXISTS');
  });
});

describe('suspectReviewIds', () => {
  const r = (id: string, variantLabel: string | null, name = 'Nước giặt Bạc hà 100ml', source = 'SHOPEE') => ({ id, source, variantLabel, product: { name, variations: [{ name: '100ml' }] } });
  const db = (rows: unknown[]) => ({ review: { findMany: jest.fn().mockResolvedValue(rows) } }) as never;
  const rows = [r('ok1', '100ml'), r('multi1', 'Nước lau sàn Sả chanh|Vệ sinh bồn cầu'), r('sib1', 'Nước giặt hương Quế Sả'), r('none', null)];

  it('multi chỉ lấy tin gộp nhiều loại hàng; suspect lấy cả multi và sibling; không lấy ok', async () => {
    expect(await suspectReviewIds(db(rows), 'multi')).toEqual(['multi1']);
    const suspect = await suspectReviewIds(db(rows), 'suspect');
    expect(suspect).toContain('multi1');
    expect(suspect).toContain('sib1');
    expect(suspect).not.toContain('ok1');
    expect(suspect).not.toContain('none');
  });

  it('chỉ đọc đánh giá sàn CÓ ẢNH và có nhãn lựa chọn (đánh giá trong app không bao giờ bị nghi)', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await suspectReviewIds({ review: { findMany } } as never, 'suspect');
    expect(findMany.mock.calls[0]![0].where).toEqual({ source: { not: 'APP' }, variantLabel: { not: null }, NOT: { images: { isEmpty: true } } });
    expect(findMany.mock.calls[0]![0].take).toBeLessThanOrEqual(3000);
    expect(findMany.mock.calls[0]![0].orderBy).toEqual({ id: 'desc' }); // quá trần thì rơi đợt cũ nhất, không phải đợt mới nhất
  });
});

describe('DTO gỡ/khôi phục ảnh', () => {
  const errs = async <T extends object>(cls: new () => T, body: unknown) => (await validate(plainToInstance(cls, body) as object)).map((e) => e.property).sort();

  it('RemoveReviewImageDto: index nguyên 0..999, key bắt buộc, lý do tối đa REVIEW_IMAGE_REASON_MAX ký tự', async () => {
    expect(await errs(RemoveReviewImageDto, { index: 0, key: 'k' })).toEqual([]);
    expect(await errs(RemoveReviewImageDto, { index: 1, key: 'k', reason: 'x'.repeat(200) })).toEqual([]);
    expect(await errs(RemoveReviewImageDto, { index: 1, key: 'k', reason: 'x'.repeat(201) })).toEqual(['reason']);
    expect(await errs(RemoveReviewImageDto, { index: -1, key: 'k' })).toEqual(['index']);
    expect(await errs(RemoveReviewImageDto, { index: 1000, key: 'k' })).toEqual(['index']);
    expect(await errs(RemoveReviewImageDto, { index: 1.5, key: 'k' })).toEqual(['index']);
    expect(await errs(RemoveReviewImageDto, { index: 0 })).toEqual(['key']);
  });

  it('RestoreReviewImageDto: cần auditId chữ', async () => {
    expect(await errs(RestoreReviewImageDto, { auditId: 'abc' })).toEqual([]);
    expect(await errs(RestoreReviewImageDto, {})).toEqual(['auditId']);
    expect(await errs(RestoreReviewImageDto, { auditId: 5 })).toEqual(['auditId']);
  });
});
