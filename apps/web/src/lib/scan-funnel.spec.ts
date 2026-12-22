// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCAN_FUNNEL_STEPS } from '@tubutree/shared-types';

const track = vi.fn();
vi.mock('@/lib/analytics', () => ({ trackWebEvent: (...a: unknown[]) => track(...a) }));

import { KNOWN_STEPS, resetScanFunnel, setScanFunnelEnabled, trackScanOrder, trackScanStep } from './scan-funnel';

beforeEach(() => {
  track.mockClear();
  sessionStorage.clear();
  resetScanFunnel();
});
afterEach(() => vi.restoreAllMocks());

describe('scan-funnel', () => {
  it('danh sách bước trùng shared-types', () => {
    expect([...KNOWN_STEPS]).toEqual([...SCAN_FUNNEL_STEPS]);
  });

  it('cờ tắt (mặc định): không gửi gì', () => {
    trackScanStep('view');
    expect(track).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('tubu_scan_funnel_steps')).toBeNull();
  });

  it('cờ bật: gửi đúng tên sự kiện và chỉ có khoá step', () => {
    setScanFunnelEnabled(true);
    trackScanStep('form');
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('scan_funnel', { step: 'form' });
  });

  it('mỗi bước một lần mỗi phiên, kể cả khi tải lại trang (sổ trong sessionStorage)', () => {
    setScanFunnelEnabled(true);
    trackScanStep('view');
    trackScanStep('view');
    resetScanFunnel();
    setScanFunnelEnabled(true);
    trackScanStep('view');
    trackScanStep('camera');
    expect(track.mock.calls.map((c) => (c[1] as { step: string }).step)).toEqual(['view', 'camera']);
  });

  it('tối đa 5 sự kiện mỗi phiên dù gọi lặp', () => {
    setScanFunnelEnabled(true);
    for (let i = 0; i < 4; i++) for (const s of KNOWN_STEPS) trackScanStep(s);
    expect(track).toHaveBeenCalledTimes(5);
  });

  it('storage bị chặn: vẫn đếm một lần bằng bộ nhớ, không ném', () => {
    setScanFunnelEnabled(true);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => {
      trackScanStep('manual');
      trackScanStep('manual');
    }).not.toThrow();
    expect(track).toHaveBeenCalledTimes(1);
  });

  it('đặt đơn: chỉ ghi order khi phiên này đã thêm giỏ từ kệ sau quét, và chỉ một lần', () => {
    trackScanOrder();
    setScanFunnelEnabled(true);
    trackScanStep('view');
    trackScanStep('shelf');
    trackScanOrder();
    expect(track.mock.calls.map((c) => (c[1] as { step: string }).step)).toEqual(['view', 'shelf']);
    trackScanStep('add');
    setScanFunnelEnabled(false);
    trackScanOrder();
    trackScanOrder();
    expect(track).toHaveBeenLastCalledWith('scan_funnel', { step: 'order' });
    expect(track).toHaveBeenCalledTimes(4);
  });

  it('đặt đơn: sổ hỏng thì không ném, không gửi', () => {
    sessionStorage.setItem('tubu_scan_funnel_steps', '{hỏng');
    expect(() => trackScanOrder()).not.toThrow();
    expect(track).not.toHaveBeenCalled();
  });

  it('gửi sự kiện lỗi cũng không ném ra ngoài', () => {
    setScanFunnelEnabled(true);
    track.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    expect(() => trackScanStep('decoded')).not.toThrow();
  });

  it('sổ hỏng trong sessionStorage: bỏ qua, đếm lại từ đầu', () => {
    setScanFunnelEnabled(true);
    sessionStorage.setItem('tubu_scan_funnel_steps', '{not json');
    trackScanStep('view');
    expect(track).toHaveBeenCalledTimes(1);
  });
});
