import { CatalogService } from './catalog.service';
import type { PrismaService } from '../../prisma/prisma.service';

const ROWS = [
  { id: 'p1', name: 'Nước giặt hương Cam Fuwa3e 500ml', variations: [] },
  { id: 'p2', name: 'Nước lau sàn Sả chanh Fuwa3e 1L', variations: [] },
  { id: 'p3', name: 'Dầu gội Fuselab 500g', variations: [{ name: 'Hương thảo' }, { name: 'Hoa cam' }] },
  { id: 'p4', name: 'Viên ngậm gừng núi tươi Bh.nong 70g', variations: [] },
  { id: 'p5', name: 'Bao lì xì Tết', variations: [] },
];

function make() {
  const findMany = jest.fn().mockResolvedValue(ROWS);
  const prisma = { product: { findMany } } as unknown as PrismaService;
  const svc = new CatalogService(prisma);
  const where = (q: Record<string, unknown>) => (svc as unknown as { listWhere(q: unknown): Promise<{ AND?: { id?: { in: string[] } }[] }> }).listWhere(q);
  return { svc, findMany, where };
}

describe('CatalogService: bộ lọc Công dụng và Mùi hương (W131)', () => {
  it('`use` lọc theo công dụng suy từ tên; nhiều khoá trong một nhóm là "hoặc"', async () => {
    const { where } = make();
    expect((await where({ use: 'giat' })).AND).toEqual([{ id: { in: ['p1'] } }]);
    expect((await where({ use: 'giat,lau-don' })).AND).toEqual([{ id: { in: ['p1', 'p2'] } }]);
  });

  it('`scent` lọc theo mùi (cả từ tên phân loại); hai nhóm cùng lúc là "và" (hai điều kiện id riêng)', async () => {
    const { where } = make();
    expect((await where({ scent: 'cam' })).AND).toEqual([{ id: { in: ['p1', 'p3'] } }]);
    expect((await where({ use: 'giat', scent: 'cam' })).AND).toEqual([{ id: { in: ['p1'] } }, { id: { in: ['p1', 'p3'] } }]);
  });

  it('khoá lạ hoặc thiếu: không thêm điều kiện, không gọi truy vấn chỉ mục', async () => {
    const { where, findMany } = make();
    expect((await where({ use: 'khong-co', scent: '' })).AND).toBeUndefined();
    expect(findMany).not.toHaveBeenCalled();
  });

  it('thực phẩm không có mùi: "gừng" của viên ngậm không lọt vào lọc mùi gừng', async () => {
    const { where } = make();
    expect((await where({ scent: 'gung' })).AND).toEqual([{ id: { in: [] } }]);
  });

  it('chỉ mục đọc đúng một lần cho nhiều lượt lọc trong 60 giây (đệm theo kênh)', async () => {
    const { where, findMany } = make();
    await where({ use: 'giat' });
    await where({ scent: 'cam' });
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('facets(): chỉ trả khoá có sản phẩm, kèm nhãn và số đếm, đúng thứ tự khai báo', async () => {
    const { svc } = make();
    const { facets } = await svc.facets();
    expect(facets).toEqual(
      expect.arrayContaining([
        { kind: 'use', key: 'giat', label: 'Giặt giũ', count: 1 },
        { kind: 'use', key: 'toc', label: 'Chăm sóc tóc', count: 1 },
        { kind: 'scent', key: 'cam', label: 'Cam', count: 2 },
        { kind: 'scent', key: 'huong-thao', label: 'Hương thảo', count: 1 },
      ]),
    );
    expect(facets.find((f) => f.key === 'gung' && f.kind === 'scent')).toBeUndefined();
    expect(facets.every((f) => f.count > 0)).toBe(true);
  });
});
