import { canonicalIds, mergedFamilies } from './merged-family';

type Row = { id: string; mergedIntoId: string | null };
const dbOf = (rows: Row[]) =>
  ({
    user: {
      findMany: jest.fn(async ({ where }: { where: { id?: { in: string[] }; mergedIntoId?: { in: string[] } } }) =>
        rows.filter((r) => (where.id ? where.id.in.includes(r.id) : where.mergedIntoId!.in.includes(r.mergedIntoId ?? '\0'))),
      ),
    },
  }) as never;

describe('merged-family', () => {
  const rows: Row[] = [
    { id: 'T', mergedIntoId: null },
    { id: 'S1', mergedIntoId: 'T' },
    { id: 'S2', mergedIntoId: 'S1' },
    { id: 'U', mergedIntoId: null },
  ];

  it('họ của đích gồm nguồn trực tiếp và nguồn gián tiếp; id không gộp chỉ có chính nó', async () => {
    const { family, owner } = await mergedFamilies(dbOf(rows), ['T', 'U']);
    expect(family.get('T')!.sort()).toEqual(['S1', 'S2', 'T']);
    expect(family.get('U')).toEqual(['U']);
    expect(owner.get('S2')).toBe('T');
  });

  it('canonicalIds quy nguồn về đích theo chuỗi, giữ nguyên id không gộp', async () => {
    const m = await canonicalIds(dbOf(rows), ['S2', 'S1', 'T', 'U']);
    expect([...m]).toEqual(expect.arrayContaining([['S2', 'T'], ['S1', 'T'], ['T', 'T'], ['U', 'U']]));
  });

  it('chuỗi vòng không lặp vô hạn', async () => {
    const loop: Row[] = [{ id: 'A', mergedIntoId: 'B' }, { id: 'B', mergedIntoId: 'A' }];
    await expect(canonicalIds(dbOf(loop), ['A'])).resolves.toBeInstanceOf(Map);
    await expect(mergedFamilies(dbOf(loop), ['A'])).resolves.toBeTruthy();
  });

  it('roots lẫn nguồn và đích: nguồn quy về đích, family của nguồn là họ của đích, owner nguồn → đích', async () => {
    const { family, owner } = await mergedFamilies(dbOf(rows), ['S2', 'T', 'U']);
    expect(family.get('T')!.sort()).toEqual(['S1', 'S2', 'T']);
    expect(family.get('S2')!.sort()).toEqual(['S1', 'S2', 'T']);
    expect(family.get('U')).toEqual(['U']);
    expect(owner.get('S2')).toBe('T');
    expect(owner.get('S1')).toBe('T');
  });
});
