// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { conveyorDecode, type MiniConveyorItem } from '@tubutree/shared-types';
import { CONVEYOR_LEAD_MS, CONVEYOR_ROUND_MS } from '@tubutree/app-core/game-mini/conveyor';
import { click, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('next/link', () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: vi.fn() } }));

import { renderHook } from '@/test-utils/render-hook';
import { sfx } from '@/lib/sfx';
import { SFX_MUTED_KEY } from '@tubutree/app-core/game-hub/sfx';
import { arcadeCopy } from '@tubutree/app-core/game-mini/arcade-copy';
import MiniEcoMerge from './mini-eco-merge';
import MiniGreenConveyor from './mini-green-conveyor';
import { useArcadeSound } from './mini-arcade-hooks';
import { SoundToggle as GardenSoundToggle } from '../sound-toggle';

const BINS = ['recycle', 'organic', 'refill'] as const;
const items: MiniConveyorItem[] = Array.from({ length: 24 }, (_, i) => ({ id: `m-${i}`, label: `Món ${i}`, art: 'can', bin: BINS[i % 3]!, golden: false }));
const q = (r: Rendered, id: string) => r.container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const key = (k: string) => act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: k })));

let r: Rendered | null = null;
beforeEach(() => {
  localStorage.clear();
  act(() => sfx.setMuted(false));
  localStorage.clear();
  mocks.get.mockResolvedValue({ enabled: false });
});
afterEach(() => {
  r?.unmount();
  r = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** AudioContext giả đếm số nốt đã phát, để biết bộ phát của bàn chơi có kêu hay không. */
function stubAudio() {
  const count = { oscillators: 0 };
  const param = { value: 0, setValueAtTime: () => undefined, linearRampToValueAtTime: () => undefined, exponentialRampToValueAtTime: () => undefined };
  class FakeCtx {
    state = 'running';
    currentTime = 0;
    destination = {};
    resume = () => Promise.resolve();
    close = () => Promise.resolve();
    createOscillator = () => {
      count.oscillators += 1;
      return { type: '', frequency: { ...param }, connect: () => undefined, start: () => undefined, stop: () => undefined };
    };
    createGain = () => ({ gain: { ...param }, connect: () => undefined });
  }
  vi.stubGlobal('AudioContext', FakeCtx);
  return count;
}

describe('MiniEcoMerge (web)', () => {
  it('phím mũi tên dồn bàn trên máy tính; ô đặt theo data-cell', () => {
    r = render(<MiniEcoMerge content={{ seed: 7, size: 4, goal: 256, maxMoves: 2000 }} onFinish={vi.fn()} onStatus={vi.fn()} />);
    expect(r.container.querySelectorAll('[data-testid="eco-merge-tile"]')).toHaveLength(2);
    for (const k of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown']) key(k);
    expect(Number(q(r, 'eco-merge-grid')!.getAttribute('data-moves'))).toBeGreaterThan(0);
    for (const t of r.container.querySelectorAll('[data-testid="eco-merge-tile"]')) expect(t.getAttribute('data-cell')).toMatch(/^\d{1,2}$/);
  });

  it('phím gõ trong ô tìm ở đầu trang hay đang ghép chữ bằng bộ gõ không dồn bàn, chữ vẫn vào ô', () => {
    r = render(
      <>
        <input data-testid="site-search" />
        <MiniEcoMerge content={{ seed: 7, size: 4, goal: 256, maxMoves: 2000 }} onFinish={vi.fn()} onStatus={vi.fn()} />
      </>,
    );
    const input = q(r, 'site-search')!;
    act(() => {
      for (const k of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'a', 's', 'd', 'w']) {
        expect(input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))).toBe(true);
      }
      for (const k of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown']) window.dispatchEvent(new KeyboardEvent('keydown', { key: k, isComposing: true }));
    });
    expect(q(r, 'eco-merge-grid')!.getAttribute('data-moves')).toBe('0');
    for (const k of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown']) key(k);
    expect(Number(q(r, 'eco-merge-grid')!.getAttribute('data-moves'))).toBeGreaterThan(0);
  });
});

describe('MiniGreenConveyor (web)', () => {
  it('chạm thùng đúng cộng điểm; hết giờ nộp đủ 24 ký tự', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const onFinish = vi.fn();
    r = render(<MiniGreenConveyor content={{ seed: 1, bins: [...BINS], items }} onFinish={onFinish} onStatus={vi.fn()} />);
    act(() => void vi.advanceTimersByTime(CONVEYOR_LEAD_MS + 100));
    click(q(r, 'conveyor-bin-recycle'));
    expect(q(r, 'conveyor-score')!.textContent).toBe('1');
    act(() => void vi.advanceTimersByTime(CONVEYOR_ROUND_MS));
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(conveyorDecode((onFinish.mock.calls[0]![0] as string[])[0], 24)?.[0]).toBe('recycle');
  });
});

describe('âm thanh: một công tắc cho Vườn Xanh và bàn chơi (web)', () => {
  it('bấm nút ở đầu Vườn Xanh thì nút trên bàn đổi theo, bộ phát của bàn im; bấm nút trên bàn thì đầu Vườn đổi theo', () => {
    const audio = stubAudio();
    r = render(
      <>
        <GardenSoundToggle />
        <MiniEcoMerge content={{ seed: 3, size: 4, goal: 256, maxMoves: 2000 }} onFinish={vi.fn()} onStatus={vi.fn()} />
      </>,
    );
    const hook = renderHook(() => useArcadeSound());
    const board = q(r, 'arcade-sound')!;
    const garden = q(r, 'sound-toggle')!;
    expect(board.getAttribute('aria-label')).toBe(arcadeCopy('sound.off'));
    act(() => hook.result.current.synth.play('win'));
    const loud = audio.oscillators;
    expect(loud).toBeGreaterThan(0);
    click(garden);
    expect(garden.getAttribute('aria-pressed')).toBe('false');
    expect(board.getAttribute('aria-label')).toBe(arcadeCopy('sound.on'));
    expect(hook.result.current.on).toBe(false);
    expect(localStorage.getItem(SFX_MUTED_KEY)).toBe('1');
    act(() => hook.result.current.synth.play('win'));
    expect(audio.oscillators).toBe(loud);
    click(board);
    expect(garden.getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem(SFX_MUTED_KEY)).toBe('0');
    expect(localStorage.getItem('tubu.game.sound')).toBeNull();
    hook.unmount();
  });
});
