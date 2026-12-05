import { Injectable, NotFoundException } from '@nestjs/common';
import { STORY_V2_FLAG } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { StoryAiService, type StoryDraftProvider } from '../ai-advisor/story-ai.service';
import { parseStoryV2Draft, type StoryV2DraftResult, type StoryV2SourceFact } from '../ai-advisor/story-draft-v2';
import { SystemConfigService } from '../system-config/system-config.service';

const MSG = { noProduct: 'Không tìm thấy sản phẩm.' } as const;
const EMPTY_WARNING = 'Chưa có số liệu xanh đã duyệt hay chữ nhãn hàng nào để soạn. Duyệt số liệu hoặc điền câu chuyện nhãn hàng rồi soạn lại.';

/**
 * Bản nháp story v2 chỉ từ dữ liệu có nguồn: dòng số liệu xanh APPROVED của sản phẩm và chữ của nhãn hàng. Sau cờ `product_story.v2_enabled`
 * (tắt thì 404 như route không tồn tại). CHỈ ĐỌC: không ghi DB, không lưu bản nháp. Không có nguồn nào thì không gọi AI (khỏi tốn tiền).
 */
@Injectable()
export class StoryDraftV2Service {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: StoryAiService,
    private readonly config: SystemConfigService,
  ) {}

  async generate(productId: string, note: string | undefined): Promise<StoryV2DraftResult & { provider?: StoryDraftProvider }> {
    if ((await this.config.get<unknown>(STORY_V2_FLAG, false)) !== true) throw new NotFoundException();
    const p = await this.prisma.product.findUnique({ where: { id: productId }, select: { id: true, brand: true } });
    if (!p) throw new NotFoundException(MSG.noProduct);

    const rows = await this.prisma.productEcoFact.findMany({
      where: { productId: p.id, status: 'APPROVED' },
      select: { id: true, kind: true, variationId: true, valueGrams: true, baselineText: true, label: true, co2Grams: true, sourceUrl: true },
      orderBy: [{ kind: 'asc' }, { id: 'asc' }],
    });
    // Chỉ dòng có nguồn https: bước và cảnh số liệu chỉ dùng được những dòng đó, nên AI cũng chỉ được đưa những dòng đó (hai đường nhất quán).
    const facts: StoryV2SourceFact[] = rows.filter((r) => /^https:\/\//i.test(r.sourceUrl)).map((r) => ({ id: r.id, kind: r.kind, variationId: r.variationId, valueGrams: r.valueGrams, baselineText: r.baselineText, label: r.label, co2Grams: r.co2Grams, sourceUrl: r.sourceUrl }));
    const brand = p.brand.trim() === '' ? null : await this.prisma.brand.findFirst({ where: { name: p.brand }, select: { story: true, origin: true, storyImages: true } });

    const brandHasText = !!brand && [brand.story, brand.origin].some((t) => typeof t === 'string' && t.trim() !== '');
    if (rows.length === 0 && !brandHasText) {
      return { draft: { facts: [], brand: [], process: [], usage: [] }, dropped: [], warnings: [EMPTY_WARNING], needsFromOwner: [] };
    }
    // Bước chỉ được dẫn số liệu có nguồn https; không có thì AI không thể viết bước nào, chỉ còn công tắc nhãn hàng (mã tự quyết) nên không gọi AI trả phí.
    if (facts.length === 0) {
      return parseStoryV2Draft(JSON.stringify({ brand: { show: ['story', 'origin', 'storyImages'] } }), { facts, brand });
    }
    return this.ai.draftV2({ facts, brand }, note ?? '');
  }
}
