// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import { FlowerThumb } from './flower-thumb';

const ORIGINAL = 'https://cdn.lavieestbelle.vn/media/images/products/a.jpg';
let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

const fail = (root: ParentNode) => act(() => void root.querySelector('img')!.dispatchEvent(new Event('error')));

describe('FlowerThumb', () => {
  it('bản đổi cỡ lỗi thì thử ảnh gốc, ảnh gốc cũng lỗi thì vẽ hình thay còn đọc được tên bó hoa, không để ô trống', () => {
    mounted = render(<FlowerThumb src={ORIGINAL} alt="Jardin Privé" />);
    const root = mounted.container;
    expect(root.querySelector('img')!.getAttribute('src')).toContain('/img?w=');
    fail(root);
    expect(root.querySelector('img')!.getAttribute('src')).toBe(ORIGINAL);
    fail(root);
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('Jardin Privé');
    expect(root.querySelector('[role="img"] svg')).not.toBeNull();
  });
});
