// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const made: { state: string; resume: ReturnType<typeof vi.fn> }[] = [];
class FakeAudio {
  state = 'suspended';
  resume = vi.fn(async () => undefined);
  constructor() {
    made.push(this);
  }
}
const tap = () => window.dispatchEvent(new Event('pointerup'));

beforeEach(() => {
  made.length = 0;
  localStorage.clear();
  vi.resetModules();
  vi.stubGlobal('AudioContext', FakeAudio);
});
afterEach(() => vi.unstubAllGlobals());

// Tạo AudioContext chặn trình duyệt khoảng 140 ms (CPU chậm 4 lần): tạo ngay trong cú chạm thì nút quay đứng im từng ấy.
describe('prepareSfx: tạo sẵn AudioContext trước cú chạm đầu', () => {
  it('đã tạo sẵn thì cú chạm không tạo thêm, chỉ đánh thức đúng cái đó', async () => {
    const { prepareSfx } = await import('./sfx');
    prepareSfx();
    prepareSfx();
    expect(made).toHaveLength(1);
    expect(made[0]!.resume).not.toHaveBeenCalled();
    tap();
    expect(made).toHaveLength(1);
    expect(made[0]!.resume).toHaveBeenCalled();
  });

  it('khách chạm trước khi kịp tạo sẵn: không tạo cái thứ hai', async () => {
    const { prepareSfx } = await import('./sfx');
    tap();
    prepareSfx();
    expect(made).toHaveLength(1);
  });

  it('khách đã tắt tiếng: không tạo gì', async () => {
    localStorage.setItem('tubu.sfx.muted', '1');
    const { prepareSfx } = await import('./sfx');
    prepareSfx();
    expect(made).toHaveLength(0);
  });

  it('tạo lỗi: im lặng, không ném', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          throw new Error('hết chỗ');
        }
      },
    );
    const { prepareSfx } = await import('./sfx');
    expect(() => prepareSfx()).not.toThrow();
  });
});
