// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { flush, flushUntil, render, settleAct, type Rendered } from './dom';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let r: Rendered | null = null;
afterEach(() => {
  r?.unmount();
  r = null;
});

describe('flush và settleAct: ca hết giờ không kéo đỏ ca sau', () => {
  it('thân ca bị bỏ dở dừng hẳn sau settleAct, không mở act() mới; cây vẽ sau đó vẫn hiện', async () => {
    let resumed = false;
    const abandoned = async () => {
      await flush(20);
      resumed = true;
      await flush(20);
    };
    void abandoned();
    await settleAct();
    await wait(30);
    expect(resumed).toBe(false);
    r = render(<p>xin chào</p>);
    expect(r.container.textContent).toBe('xin chào');
  });

  it('flushUntil bị bỏ dở cũng dừng', async () => {
    let asked = 0;
    void flushUntil(() => (asked++, false));
    await settleAct();
    const seen = asked;
    await wait(30);
    expect(asked).toBe(seen);
  });

  it('sau settleAct, flush của ca mới chạy bình thường', async () => {
    let asked = 0;
    await flushUntil(() => ++asked === 3);
    expect(asked).toBe(3);
  });
});
