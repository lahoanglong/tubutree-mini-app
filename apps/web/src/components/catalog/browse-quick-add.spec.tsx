// @vitest-environment jsdom
import { act, useContext, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { ProductCardQuickAddContext, type ProductCardQuickAdd } from '@/components/mini/product-card-quick-add';

const realAdd = vi.fn();
let busyId: string | null = null;
let mounts = 0;

vi.mock('./browse-quick-add-bridge', () => ({
  default: ({ onChange }: { onChange: (api: ProductCardQuickAdd) => void }) => {
    useEffect(() => {
      mounts += 1;
      onChange({ add: realAdd, busyId });
    }, [onChange]);
    return <p data-testid="feedback">đã thêm</p>;
  },
}));

import { BrowseQuickAdd } from './browse-quick-add';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const product = (id: string) => ({ id, name: `Món ${id}` }) as unknown as ProductCard;

function Card({ id }: { id: string }) {
  const qa = useContext(ProductCardQuickAddContext);
  return (
    <button type="button" data-busy={qa?.busyId === id} onClick={(e) => qa?.add(product(id), e.currentTarget)}>
      {qa ? `thêm ${id}` : 'không có nút'}
    </button>
  );
}

let host: HTMLElement;
let root: Root;
const flush = () =>
  act(async () => {
    await vi.dynamicImportSettled();
  });
const tap = (id: string) =>
  act(async () => {
    [...host.querySelectorAll('button')].find((b) => b.textContent === `thêm ${id}`)!.click();
  });

beforeEach(async () => {
  realAdd.mockReset();
  busyId = null;
  mounts = 0;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () =>
    root.render(
      <BrowseQuickAdd>
        <Card id="a" />
        <Card id="b" />
      </BrowseQuickAdd>,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('BrowseQuickAdd: nút ＋ của lưới Danh mục, đường giỏ nhanh tải sau cú chạm đầu', () => {
  it('thẻ có nút ＋ ngay, khi chưa tải gì', () => {
    expect(host.textContent).toContain('thêm a');
    expect(mounts).toBe(0);
    expect(host.querySelector('[data-testid="feedback"]')).toBeNull();
  });

  it('cú chạm đầu tải đường giỏ nhanh rồi phát lại đúng một lần với đúng món và nút', async () => {
    await tap('a');
    await flush();
    expect(realAdd).toHaveBeenCalledTimes(1);
    const [added, origin] = realAdd.mock.calls[0] as [ProductCard, Element];
    expect(added.id).toBe('a');
    expect(origin).toBe(host.querySelector('button'));
    expect(host.querySelector('[data-testid="feedback"]')).not.toBeNull();
  });

  it('các cú chạm sau đi thẳng, không tải lại và không phát lại cú cũ', async () => {
    await tap('a');
    await flush();
    await tap('b');
    expect(realAdd.mock.calls.map((c) => (c[0] as ProductCard).id)).toEqual(['a', 'b']);
    expect(mounts).toBe(1);
  });

  it('trong lúc tải: thẻ vừa chạm báo bận, chạm thêm thẻ khác bị bỏ qua, chỉ cú đầu được phát lại', async () => {
    await act(async () => {
      const [a, b] = [...host.querySelectorAll('button')];
      a!.click();
      expect(a!.getAttribute('data-busy')).toBe('false');
      b!.click();
    });
    await flush();
    expect(realAdd.mock.calls.map((c) => (c[0] as ProductCard).id)).toEqual(['a']);
  });

  it('nút của món đang thêm báo bận theo đường giỏ nhanh thật', async () => {
    busyId = 'a';
    await tap('a');
    await flush();
    expect(host.querySelector('button')!.getAttribute('data-busy')).toBe('true');
  });
});
