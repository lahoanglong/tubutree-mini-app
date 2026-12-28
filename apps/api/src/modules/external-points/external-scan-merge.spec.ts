import { RaceDb } from '../../../test/fakes/race-db.fake';
import { MONTHLY_CAP_REVIEW_REASON } from './external-claim.rules';
import { moveScanClaimsForMerge } from './external-scan-merge';

const CAP = 200_000;
const at = (minute: number) => new Date(Date.UTC(2026, 11, 10, 3, minute));

function setup(claims: { id: string; userId: 'email' | 'zalo'; points: number; state?: string; createdAt?: Date; kind?: string; reviewReason?: string }[]) {
  const db = new RaceDb({ externalPointsClaim: {}, externalClaimEvent: {} });
  db.seed(
    'externalPointsClaim',
    claims.map((c, i) => ({ state: 'PENDING', kind: 'SCAN', reviewReason: null, decidedById: 'nv', createdAt: at(i), ...c })),
  );
  const move = () => db.client.$transaction((tx: never) => moveScanClaimsForMerge(tx, { sourceId: 'email', targetId: 'zalo', cap: CAP }));
  return { move, row: (id: string) => db.row('externalPointsClaim', id)!, events: () => db.rows('externalClaimEvent') };
}

describe('moveScanClaimsForMerge', () => {
  it('trong trần: chỉ đổi chủ, không đụng điểm, trạng thái và người duyệt', async () => {
    const t = setup([{ id: 'a', userId: 'email', points: 100_000 }, { id: 'b', userId: 'zalo', points: 100_000 }]);
    expect(await t.move()).toEqual([]);
    expect(t.row('a')).toMatchObject({ userId: 'zalo', state: 'PENDING', points: 100_000, decidedById: 'nv' });
    expect(t.events()).toHaveLength(0);
  });

  it('điểm đã cộng chiếm trần trước; hết trần thì mã còn lại về 0 điểm, giữ lý do cũ', async () => {
    const t = setup([
      { id: 'cho', userId: 'zalo', points: 60_000, reviewReason: 'Lý do cũ', state: 'REVIEW' },
      { id: 'cong1', userId: 'zalo', points: 100_000, state: 'CREDITED' },
      { id: 'cong2', userId: 'email', points: 150_000, state: 'CREDITED' },
    ]);
    expect(await t.move()).toEqual([{ id: 'cho', from: 60_000, to: 0 }]);
    expect(t.row('cho')).toMatchObject({ state: 'REVIEW', points: 0, reviewReason: `Lý do cũ; ${MONTHLY_CAP_REVIEW_REASON}`, decidedById: null });
    expect(t.row('cong1')).toMatchObject({ state: 'CREDITED', points: 100_000 });
    expect(t.row('cong2')).toMatchObject({ userId: 'zalo', state: 'CREDITED', points: 150_000 });
  });

  it('một bên đã vượt trần từ trước (nhân viên duyệt): chỉ bớt phần lần gộp thêm vào', async () => {
    const t = setup([
      { id: 'a', userId: 'zalo', points: 150_000 },
      { id: 'b', userId: 'zalo', points: 150_000 },
      { id: 'c', userId: 'email', points: 50_000 },
    ]);
    expect(await t.move()).toEqual([{ id: 'c', from: 50_000, to: 0 }]);
    expect(t.row('b')).toMatchObject({ state: 'PENDING', points: 150_000, decidedById: 'nv' });
  });

  it('tháng chỉ một bên có điểm thì không xét; mã chat không tính vào trần mã quét', async () => {
    const t = setup([
      { id: 'a', userId: 'zalo', points: 200_000 },
      { id: 'b', userId: 'email', points: 150_000, createdAt: new Date(Date.UTC(2026, 10, 10)) },
      { id: 'chat', userId: 'email', points: 90_000, kind: 'PHONE' },
    ]);
    expect(await t.move()).toEqual([]);
    expect(t.row('chat')).toMatchObject({ userId: 'zalo', points: 90_000 });
  });
});
