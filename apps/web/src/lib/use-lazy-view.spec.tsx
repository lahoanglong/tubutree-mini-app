// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@/test-utils/dom';
import { useLazyView } from './use-lazy-view';

const Box = () => <b>hộp</b>;
let load: ReturnType<typeof vi.fn<() => Promise<typeof Box>>>;
const stableLoad = () => load();

function Probe({ retryKey }: { retryKey?: number }) {
  const View = useLazyView(stableLoad, retryKey);
  return <span>{View ? <View /> : 'chưa có'}</span>;
}

const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('useLazyView', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    load = vi.fn();
  });
  afterEach(() => vi.useRealTimers());

  it('tải một lần sau khi dựng, trả thành phần khi tải xong', async () => {
    load.mockResolvedValue(Box);
    const r = render(<Probe />);
    expect(r.container.textContent).toBe('chưa có');
    await settle();
    expect(r.container.textContent).toBe('hộp');
    await advance(60_000);
    expect(load).toHaveBeenCalledTimes(1);
    r.unmount();
  });

  it('tải hỏng: tự thử lại sau 2 giây rồi 4 giây, tải được thì dừng', async () => {
    load.mockRejectedValueOnce(new Error('mất mạng')).mockRejectedValueOnce(new Error('mất mạng')).mockResolvedValue(Box);
    const r = render(<Probe />);
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    await advance(1_999);
    expect(load).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(load).toHaveBeenCalledTimes(2);
    await advance(3_999);
    expect(load).toHaveBeenCalledTimes(2);
    expect(r.container.textContent).toBe('chưa có');
    await advance(1);
    expect(load).toHaveBeenCalledTimes(3);
    expect(r.container.textContent).toBe('hộp');
    r.unmount();
  });

  it('retryKey đổi lúc đang chờ thử lại: thử ngay, không chờ hết hạn', async () => {
    load.mockRejectedValueOnce(new Error('mất mạng')).mockResolvedValue(Box);
    let setKey: (k: number) => void = () => undefined;
    function Host() {
      const [k, setK] = useState(0);
      setKey = setK;
      return <Probe retryKey={k} />;
    }
    const r = render(<Host />);
    await settle();
    expect(r.container.textContent).toBe('chưa có');
    await act(async () => setKey(1));
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(r.container.textContent).toBe('hộp');
    r.unmount();
  });

  it('khoảng thử lại không vượt 30 giây; gỡ component thì thôi thử', async () => {
    load.mockRejectedValue(new Error('mất mạng'));
    const r = render(<Probe />);
    await settle();
    // Mỗi lượt hẹn giờ chỉ được đặt sau khi React dựng lại, nên tua từng mốc một.
    for (const ms of [2_000, 4_000, 8_000, 16_000]) await advance(ms);
    expect(load).toHaveBeenCalledTimes(5);
    await advance(29_999);
    expect(load).toHaveBeenCalledTimes(5);
    await advance(1);
    expect(load).toHaveBeenCalledTimes(6);
    r.unmount();
    await advance(120_000);
    expect(load).toHaveBeenCalledTimes(6);
  });

  it('chunk mất hẳn (bản dựng cũ đã gỡ): thôi tự thử sau 10 lần hẹn giờ, retryKey đổi vẫn thử lại', async () => {
    load.mockRejectedValue(new Error('404'));
    let setKey: (k: number) => void = () => undefined;
    function Host() {
      const [k, setK] = useState(0);
      setKey = setK;
      return <Probe retryKey={k} />;
    }
    const r = render(<Host />);
    await settle();
    for (let i = 0; i < 12; i++) await advance(30_000);
    expect(load).toHaveBeenCalledTimes(11);
    await advance(600_000);
    expect(load).toHaveBeenCalledTimes(11);
    await act(async () => setKey(1));
    await settle();
    expect(load).toHaveBeenCalledTimes(12);
    await advance(600_000);
    expect(load).toHaveBeenCalledTimes(12);
    r.unmount();
  });
});
