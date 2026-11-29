// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { click, render, type Rendered } from '@/test-utils/dom';
import { useShallowTab } from './use-shallow-tab';

const KEYS = ['all', 'shipping', 'done'] as const;

function Tabs({ param }: { param?: string }) {
  const [tab, setTab] = useShallowTab(KEYS, 'all', param);
  return (
    <div>
      <output>{tab}</output>
      {KEYS.map((k) => (
        <button key={k} type="button" data-k={k} onClick={() => setTab(k)}>
          {k}
        </button>
      ))}
    </div>
  );
}

let mounted: Rendered | null = null;
const shown = () => mounted!.container.querySelector('output')!.textContent;
const pick = (k: string) => click(mounted!.container.querySelector(`[data-k="${k}"]`));

beforeEach(() => window.history.replaceState({}, '', '/tai-khoan'));
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('useShallowTab: tab trong trang ghi vào query bằng replace', () => {
  it('URL trần: tab mặc định; chọn tab khác thì ghi ?tab= mà không thêm mục lịch sử; về mặc định thì bỏ khỏi URL', () => {
    const before = window.history.length;
    mounted = render(<Tabs />);
    expect(shown()).toBe('all');
    pick('shipping');
    expect(shown()).toBe('shipping');
    expect(window.location.search).toBe('?tab=shipping');
    pick('all');
    expect(window.location.search).toBe('');
    expect(window.history.length).toBe(before);
  });

  it('lùi về trang (dựng lại với URL còn ?tab=): mở đúng tab đã xem', () => {
    window.history.replaceState({}, '', '/tai-khoan?tab=done');
    mounted = render(<Tabs />);
    expect(shown()).toBe('done');
  });

  it('giá trị lạ trong URL: về tab mặc định', () => {
    window.history.replaceState({}, '', '/tai-khoan?tab=xyz');
    mounted = render(<Tabs />);
    expect(shown()).toBe('all');
  });

  it('tên tham số riêng: giữ nguyên query khác và hash của trang', () => {
    window.history.replaceState({}, '', '/uu-dai?tab=qua#kho');
    mounted = render(<Tabs param="kind" />);
    expect(shown()).toBe('all');
    pick('done');
    expect(`${window.location.search}${window.location.hash}`).toBe('?tab=qua&kind=done#kho');
  });
});
