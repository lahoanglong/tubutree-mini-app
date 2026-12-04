// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { duplicateControlNames, iconOnlyControlProblems, smallTouchTargets, unlabeledFields, unnamedControls } from '@/test-utils/a11y';
import { ReviewFunnelCard } from './review-funnel-card';
import { SoldExternalPanel } from './sold-external-panel';
import { ExternalReviewImport } from './external-review-import';
import { ReviewReplyBox } from './review-reply-box';
import type { AdminReview } from '@/lib/admin-client';

// W227: màn quản trị mới của #5–#7 (phễu đánh giá, nguồn số đã bán, nhập đánh giá sàn, hộp trả lời): mọi điều khiển có tên, trường có nhãn,
// vùng bấm đủ 44px (kể cả khổ 375px: jsdom không đo bố cục nên kiểm lớp `min-h-` của Tailwind), không trùng tên.

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const step = { delivered: 10, eligible: 8, invited: 6, reviewed: 3, withMedia: 1, invitedPct: 75, reviewedPct: 37.5, withMediaPct: 12.5 };
const problems = (c: HTMLElement) => ({
  unnamed: unnamedControls(c),
  iconOnly: iconOnlyControlProblems(c),
  unlabeled: unlabeledFields(c),
  // Quy ước admin: `min-h-[44px]` ở khổ điện thoại, nhỏ hơn từ `sm:` (như ops-tabs.spec).
  small: smallTouchTargets(c).filter((x) => !x.includes('min-h-[44px]')),
  duplicates: duplicateControlNames(c),
});
const CLEAN = { unnamed: [], iconOnly: [], unlabeled: [], small: [], duplicates: [] };

describe('màn quản trị mới #5–#7: truy cập và vùng bấm', () => {
  it('thẻ phễu đánh giá (W206)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ enabled: true, windowWeeks: 8, weeks: [{ week: '2026-11-30', ...step }], total: step, products: [{ productId: 'p1', name: 'Nước rửa chén', lines: 12, reviewed: 2, missing: 10, reviewedPct: 16.7 }] })));
    const r = render(<ReviewFunnelCard />);
    mounted.push(r);
    await flush();
    expect(r.container.querySelector('[data-testid="review-funnel"]')).not.toBeNull();
    expect(problems(r.container)).toEqual(CLEAN);
  });

  it('nguồn số đã bán + nhập từ sàn (W201), có kết quả tìm và ô nhập', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json([{ productId: 'p1', name: 'Nước giặt', soldApp: 12, soldExternal: 300, total: 312, lastExternalChange: null }])),
    );
    const r = render(<SoldExternalPanel />);
    mounted.push(r);
    typeInto(r.container.querySelector('input'), 'giặt');
    await flush();
    expect(r.container.querySelector('[data-testid="sold-sources"]')).not.toBeNull();
    expect(problems(r.container)).toEqual(CLEAN);
  });

  it('nhập đánh giá sàn (W200/W201)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({})));
    const r = render(<ExternalReviewImport />);
    mounted.push(r);
    await flush();
    expect(problems(r.container)).toEqual(CLEAN);
  });

  it('hộp trả lời của shop (W208): nút, hộp nhập mở, ô nhập có nhãn, nút đủ 44px', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({})));
    const review = { id: 'r1', rating: 5, comment: 'tốt', images: [], videoUrl: null, isVisible: true, isVerified: true, createdAt: '2026-12-01T00:00:00.000Z', source: 'APP', shopReplyText: null, shopReplyAt: null, user: { id: 'u', fullName: 'Lan', phone: null }, product: { id: 'p', name: 'Nước giặt', slug: 'giat' } } as unknown as AdminReview;
    const r = render(<ReviewReplyBox review={review} onNotice={() => undefined} />);
    mounted.push(r);
    expect(problems(r.container)).toEqual(CLEAN);
    click(byText(r.container, 'button', 'Trả lời'));
    expect(r.container.querySelector('textarea')).not.toBeNull();
    expect(problems(r.container)).toEqual(CLEAN);
  });
});
