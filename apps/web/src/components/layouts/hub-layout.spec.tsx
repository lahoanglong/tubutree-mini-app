// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import { HubLayout } from './hub-layout';

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

const part = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const wrapperOf = (c: HTMLElement, id: string) => part(c, id).parentElement!;
const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('HubLayout — lưới 12 cột cho Trang chủ máy tính', () => {
  const full = () => (
    <HubLayout banner={<div data-testid="banner" />} aside={<div data-testid="aside" />}>
      <div data-testid="rest" />
    </HubLayout>
  );

  it('từ lg là lưới 12 cột cách 6: banner chiếm 8 cột bên trái, aside 4 cột bên phải cùng hàng, phần còn lại trải 12 cột bên dưới', () => {
    mounted = render(full());
    const c = mounted.container;
    const root = part(c, 'hub-layout');
    for (const cls of ['lg:grid', 'lg:grid-cols-12', 'lg:gap-6']) expect(root.className).toContain(cls);
    expect(wrapperOf(c, 'banner').className).toEqual(expect.stringContaining('lg:col-span-8'));
    expect(wrapperOf(c, 'banner').className).toEqual(expect.stringContaining('lg:col-start-1'));
    expect(wrapperOf(c, 'aside').className).toEqual(expect.stringContaining('lg:col-span-4'));
    expect(wrapperOf(c, 'aside').className).toEqual(expect.stringContaining('lg:col-start-9'));
    expect(wrapperOf(c, 'rest').className).toEqual(expect.stringContaining('lg:col-span-12'));
  });

  it('thứ tự DOM là thứ tự của Mini (aside rồi banner rồi phần còn lại) để điện thoại xếp đúng như Mini 375px; không dùng max-md', () => {
    mounted = render(full());
    const c = mounted.container;
    expect(follows(part(c, 'aside'), part(c, 'banner'))).toBe(true);
    expect(follows(part(c, 'banner'), part(c, 'rest'))).toBe(true);
    expect(c.innerHTML).not.toContain('max-md:');
  });

  it('bannerFirst: dưới lg banner đứng trên aside; từ lg vị trí trong lưới không đổi', () => {
    mounted = render(
      <HubLayout bannerFirst banner={<div data-testid="banner" />} aside={<div data-testid="aside" />}>
        <div data-testid="rest" />
      </HubLayout>,
    );
    const c = mounted.container;
    expect(follows(part(c, 'banner'), part(c, 'aside'))).toBe(true);
    expect(wrapperOf(c, 'banner').className).toContain('lg:col-start-1');
    expect(wrapperOf(c, 'aside').className).toContain('lg:col-start-9');
  });

  it('belowBanner: dưới lg đứng giữa banner và aside; từ lg trải 12 cột ở hàng thứ hai, trên phần còn lại', () => {
    mounted = render(
      <HubLayout bannerFirst banner={<div data-testid="banner" />} belowBanner={<div data-testid="below" />} aside={<div data-testid="aside" />}>
        <div data-testid="rest" />
      </HubLayout>,
    );
    const c = mounted.container;
    expect(follows(part(c, 'banner'), part(c, 'below'))).toBe(true);
    expect(follows(part(c, 'below'), part(c, 'aside'))).toBe(true);
    for (const cls of ['contents', 'lg:block', 'lg:col-span-8', 'lg:row-start-2']) expect(wrapperOf(c, 'below').className.split(' ')).toContain(cls);
    expect(wrapperOf(c, 'aside').className.split(' ')).toContain('lg:row-span-2');
    expect(part(c, 'hub-layout').className.split(' ')).toContain('lg:grid-rows-[auto_1fr]');
  });

  it('dưới lg mọi khung bọc là display: contents (không thêm khung, bố cục như Mini)', () => {
    mounted = render(full());
    const c = mounted.container;
    for (const el of [part(c, 'hub-layout'), wrapperOf(c, 'banner'), wrapperOf(c, 'aside'), wrapperOf(c, 'rest')]) {
      expect(el.className.split(' ')[0]).toBe('contents');
      expect(el.className).toContain('lg:');
    }
  });

  it('không có banner: không vẽ khung banner và aside chiếm cả 12 cột', () => {
    mounted = render(
      <HubLayout aside={<div data-testid="aside" />}>
        <div data-testid="rest" />
      </HubLayout>,
    );
    const c = mounted.container;
    expect(c.querySelector('[data-testid="banner"]')).toBeNull();
    expect(wrapperOf(c, 'aside').className).toEqual(expect.stringContaining('lg:col-span-12'));
    expect(wrapperOf(c, 'aside').className).not.toContain('lg:col-span-4');
    expect(c.querySelectorAll('[data-hub-part="banner"]')).toHaveLength(0);
  });
});

describe('HubLayout — slot hero (khối giới thiệu mặc định, chỉ từ md)', () => {
  const withHero = () => (
    <HubLayout hero={<div data-testid="hero" />} aside={<div data-testid="aside" />}>
      <div data-testid="rest" />
    </HubLayout>
  );
  const hubPart = (c: HTMLElement, name: string) => c.querySelector<HTMLElement>(`[data-hub-part="${name}"]`);

  it('hero ẩn dưới md (điện thoại giữ đúng thứ tự Mini), từ lg đứng 8 cột trái cùng hàng với aside 4 cột phải', () => {
    mounted = render(withHero());
    const c = mounted.container;
    const hero = hubPart(c, 'hero')!;
    expect(hero.className.split(' ').slice(0, 2)).toEqual(['hidden', 'md:block']);
    for (const cls of ['lg:col-span-8', 'lg:col-start-1', 'lg:row-start-1']) expect(hero.className).toContain(cls);
    expect(hubPart(c, 'aside')!.className).toContain('lg:col-span-4');
    expect(hubPart(c, 'aside')!.className).toContain('lg:col-start-9');
    expect(c.innerHTML).not.toContain('max-md:');
  });

  it('hero đứng đầu DOM (ở md–lg nằm trên aside), rồi aside, rồi phần còn lại', () => {
    mounted = render(withHero());
    const c = mounted.container;
    expect(follows(part(c, 'hero'), part(c, 'aside'))).toBe(true);
    expect(follows(part(c, 'aside'), part(c, 'rest'))).toBe(true);
  });

  it('có banner chiến dịch thì không vẽ hero (hai khối không cùng xuất hiện)', () => {
    mounted = render(
      <HubLayout hero={<div data-testid="hero" />} banner={<div data-testid="banner" />} aside={<div data-testid="aside" />}>
        <div data-testid="rest" />
      </HubLayout>,
    );
    expect(mounted.container.querySelector('[data-testid="hero"]')).toBeNull();
    expect(mounted.container.querySelector('[data-testid="banner"]')).not.toBeNull();
  });

  it('không hero và không banner: aside vẫn chiếm 12 cột như trước', () => {
    mounted = render(
      <HubLayout aside={<div data-testid="aside" />}>
        <div data-testid="rest" />
      </HubLayout>,
    );
    expect(hubPart(mounted.container, 'hero')).toBeNull();
    expect(wrapperOf(mounted.container, 'aside').className).toContain('lg:col-span-12');
  });
});
