// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import { ClaimProgress, claimProgressSteps } from './claim-progress';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('claimProgressSteps', () => {
  it('số ngày giữ từ cấu hình; thiếu hay hỏng thì không hứa con số', () => {
    expect(claimProgressSteps(14)).toEqual(['Gửi mã', 'Chờ giao + giữ 14 ngày', 'Cộng Điểm Xanh']);
    for (const bad of [undefined, null, 0, -3, 2.5]) expect(claimProgressSteps(bad)[1]).toBe('Chờ giao + đối soát');
  });
});

describe('ClaimProgress', () => {
  it('3 bước, bước 1 xong, bước 2 là bước hiện tại, không có nút', () => {
    const r = render(<ClaimProgress pendingDays={14} />);
    mounted.push(r);
    const items = [...r.container.querySelectorAll('[data-testid="claim-progress"] li')];
    expect(items.map((li) => li.textContent)).toEqual(['Đã xong: Gửi mã', '2Chờ giao + giữ 14 ngày', '3Cộng Điểm Xanh']);
    expect(items.map((li) => li.getAttribute('aria-current'))).toEqual([null, 'step', null]);
    expect(r.container.querySelectorAll('button, a')).toHaveLength(0);
  });
});
