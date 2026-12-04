import 'reflect-metadata';
import { NotFoundException } from '@nestjs/common';
import { STORY_V2_FLAG } from '@tubutree/shared-types';
import type { PrismaService } from '../../prisma/prisma.service';
import type { StoryAiService } from '../ai-advisor/story-ai.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { StoryDraftController } from './story-draft.controller';
import { StoryDraftV2Service } from './story-draft-v2.service';

const FACT_ROW = { id: 'f1', kind: 'PLASTIC_AVOIDED', variationId: null, valueGrams: 120, baselineText: 'so với 20 chai', label: null, co2Grams: null, sourceUrl: 'https://abc.example.org/r', sourceNote: 'trang 3 (nội bộ)', status: 'APPROVED' };

function make(o: { flag?: unknown; product?: unknown; facts?: unknown[]; brand?: unknown } = {}) {
  const productFind = jest.fn(async () => ('product' in o ? o.product : { id: 'p1', brand: 'Sokfarm' }));
  const factFind = jest.fn(async () => o.facts ?? [FACT_ROW]);
  const brandFind = jest.fn(async () => ('brand' in o ? o.brand : { story: 'Chuyện nhãn', origin: 'Đà Lạt', storyImages: ['https://cdn.example.vn/b.jpg'] }));
  // Chỉ có hàm ĐỌC: bất kỳ lời gọi ghi nào (create/update/delete/upsert) sẽ ném TypeError.
  const prisma = { product: { findUnique: productFind }, productEcoFact: { findMany: factFind }, brand: { findFirst: brandFind } } as unknown as PrismaService;
  const draftV2 = jest.fn(async () => ({ draft: { facts: [], brand: [], process: [], usage: [] }, dropped: [], warnings: [], needsFromOwner: [], provider: 'deepseek' as const }));
  const config = { get: jest.fn(async (k: string, fb?: unknown) => (k === STORY_V2_FLAG ? ('flag' in o ? o.flag : true) : fb)) } as unknown as SystemConfigService;
  return { svc: new StoryDraftV2Service(prisma, { draftV2 } as unknown as StoryAiService, config), productFind, factFind, brandFind, draftV2, config };
}

describe('StoryDraftV2Service.generate', () => {
  it('cờ product_story.v2_enabled tắt, thiếu hay không phải boolean true: 404 như route không có, không đụng DB, không gọi AI', async () => {
    for (const flag of [false, undefined, 'true', 1, null]) {
      const m = make({ flag });
      await expect(m.svc.generate('p1', undefined)).rejects.toThrow(NotFoundException);
      expect(m.productFind).not.toHaveBeenCalled();
      expect(m.draftV2).not.toHaveBeenCalled();
    }
  });

  it('chỉ nạp dòng APPROVED của đúng sản phẩm; không đưa sourceNote hay status cho AI', async () => {
    const m = make();
    await m.svc.generate('p1', 'ghi chú');
    expect(m.factFind).toHaveBeenCalledWith(expect.objectContaining({ where: { productId: 'p1', status: 'APPROVED' } }));
    const [sources, note] = m.draftV2.mock.calls[0] as unknown as [{ facts: Record<string, unknown>[]; brand: unknown }, string];
    expect(note).toBe('ghi chú');
    expect(sources.facts).toHaveLength(1);
    expect(JSON.stringify(sources)).not.toContain('sourceNote');
    expect(JSON.stringify(sources)).not.toContain('nội bộ');
    expect(sources.facts[0]).not.toHaveProperty('status');
    expect(sources.brand).toMatchObject({ story: 'Chuyện nhãn', origin: 'Đà Lạt' });
  });

  it('nhãn hàng chưa công bố vẫn là dữ liệu của admin (bản nháp chỉ admin xem): đọc theo tên của sản phẩm', async () => {
    const m = make();
    await m.svc.generate('p1', undefined);
    expect(m.brandFind).toHaveBeenCalledWith(expect.objectContaining({ where: { name: 'Sokfarm' } }));
  });

  it('không có sản phẩm: 404', async () => {
    await expect(make({ product: null }).svc.generate('x', undefined)).rejects.toThrow(NotFoundException);
  });

  it('không có số liệu duyệt và không có chữ nhãn hàng: KHÔNG gọi AI (không tốn tiền), trả bản nháp rỗng kèm câu cần chủ', async () => {
    const m = make({ facts: [], brand: null });
    const r = await m.svc.generate('p1', undefined);
    expect(m.draftV2).not.toHaveBeenCalled();
    expect(r.draft).toEqual({ facts: [], brand: [], process: [], usage: [] });
    expect(r.warnings.join(' ')).toMatch(/chưa có/i);
  });

  it('chỉ đọc: kết quả là bản nháp từ AI, không lưu gì (mock prisma không có hàm ghi)', async () => {
    const m = make();
    await expect(m.svc.generate('p1', undefined)).resolves.toMatchObject({ provider: 'deepseek' });
  });

  it('M3: không có dòng số liệu nào có nguồn https thì bước không thể có: KHÔNG gọi AI, chỉ công tắc nhãn hàng do mã quyết', async () => {
    const m = make({ facts: [{ ...FACT_ROW, sourceUrl: 'http://x.vn/a' }] });
    const r = await m.svc.generate('p1', undefined);
    expect(m.draftV2).not.toHaveBeenCalled();
    expect(r.draft.brand).toEqual(['story', 'origin', 'storyImages']);
    expect(r.draft.process).toEqual([]);
    const brandOnly = make({ facts: [] });
    expect((await brandOnly.svc.generate('p1', undefined)).draft.brand).toEqual(['story', 'origin', 'storyImages']);
    expect(brandOnly.draftV2).not.toHaveBeenCalled();
  });

  it('sản phẩm không có tên nhãn hàng: không đọc Brand', async () => {
    const m = make({ product: { id: 'p1', brand: '' } });
    await m.svc.generate('p1', undefined);
    expect(m.brandFind).not.toHaveBeenCalled();
  });
});

describe('StoryDraftController: generate-v2', () => {
  it('chỉ ADMIN (cả lớp); chuyển ghi chú cho service', async () => {
    const roles = Reflect.getMetadata('roles', StoryDraftController) as unknown;
    expect(JSON.stringify(roles)).toContain('ADMIN');
    const generate = jest.fn(async () => ({}));
    const c = new StoryDraftController({} as never, { generate } as never);
    await c.generateV2('p1', { note: 'n' });
    expect(generate).toHaveBeenCalledWith('p1', 'n');
  });
});
