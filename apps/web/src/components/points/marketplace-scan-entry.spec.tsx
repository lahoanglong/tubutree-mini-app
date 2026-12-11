// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets } from '@/test-utils/a11y';
import { MARKETPLACE_SCAN_ENTRY_COPY, MarketplaceScanEntry } from './marketplace-scan-entry';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('MarketplaceScanEntry', () => {
  it('một liên kết sang /quet-ma, đủ 44px, có phụ đề ba sàn', () => {
    const r = render(<MarketplaceScanEntry />);
    mounted.push(r);
    const links = r.container.querySelectorAll('a[href]');
    expect(links).toHaveLength(1);
    expect(links[0]!.getAttribute('href')).toBe('/quet-ma');
    expect(links[0]!.textContent).toBe(`${MARKETPLACE_SCAN_ENTRY_COPY.title}${MARKETPLACE_SCAN_ENTRY_COPY.sub}`);
    expect(MARKETPLACE_SCAN_ENTRY_COPY.sub).toBe('Quét mã vận đơn Shopee, Lazada, TikTok để nhận Điểm Xanh');
    expect(smallTouchTargets(r.container, { links: true })).toEqual([]);
  });
});
