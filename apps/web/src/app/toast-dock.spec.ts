import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const webCss = strip(readFileSync(join(__dirname, 'globals.css'), 'utf8'));
const miniCss = strip(readFileSync(join(__dirname, '../../../miniapp/src/css/tokens.css'), 'utf8'));
const src = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');

describe('toast web neo trên chrome đáy (360–430px)', () => {
  it('.toast-dock: mặc định cách mép 24px + vùng an toàn', () => {
    const m = /(?:^|\})\s*\.toast-dock\s*\{([^}]*)\}/.exec(webCss);
    expect(m, 'thiếu .toast-dock').not.toBeNull();
    expect(m![1]).toMatch(/bottom:\s*calc\(1\.5rem \+ env\(safe-area-inset-bottom, 0px\)\)/);
  });

  it('có thanh 5 tab: cao hơn 60px + 12px + vùng an toàn', () => {
    expect(webCss).toMatch(/body:has\(\[data-bottom-nav\]\) \.toast-dock\s*\{\s*bottom:\s*calc\(60px \+ 12px \+ env\(safe-area-inset-bottom, 0px\)\)/);
  });

  it('có thanh dính: theo --sticky-bar-h, và luật này đứng SAU luật thanh 5 tab (cùng độ ưu tiên, thanh dính thắng)', () => {
    const sticky = /body\.has-sticky-bar \.toast-dock\s*\{\s*bottom:\s*calc\(var\(--sticky-bar-h\) \+ 12px\)/.exec(webCss);
    expect(sticky, 'thiếu body.has-sticky-bar .toast-dock').not.toBeNull();
    expect(sticky!.index).toBeGreaterThan(webCss.indexOf('body:has([data-bottom-nav]) .toast-dock'));
  });

  it.each([
    ['components/reorder/subscription-suggestion.tsx'],
    ['app/tai-khoan/yeu-thich/quick-add.tsx'],
    ['components/refill/repurchase-due-card.tsx'],
  ])('%s: toast fixed dùng toast-dock, không gắn bottom-* cố định', (rel) => {
    const s = src(rel);
    expect(s).toMatch(/toast-dock fixed/);
    expect(s).not.toMatch(/fixed[^"'`]*\bbottom-(6|24)\b/);
  });
});

describe('toast Mini App neo trên chrome đáy', () => {
  it('mặc định chừa vùng an toàn đáy', () => {
    const m = /(?:^|\})\s*\.tubu-toast\s*\{([^}]*)\}/.exec(miniCss);
    expect(m![1]).toMatch(/bottom:\s*calc\(12px \+ var\(--safe-bottom\)\)/);
  });

  it('thanh 5 tab rồi thanh CTA dính: toast đáy né cả hai', () => {
    const nav = miniCss.indexOf("html:has([data-bottom-nav]) .tubu-toast[data-position='bottom']");
    const bar = miniCss.indexOf("html[data-sticky-bar] .tubu-toast[data-position='bottom']");
    expect(nav).toBeGreaterThan(-1);
    expect(bar).toBeGreaterThan(nav);
    expect(miniCss).toMatch(/bottom:\s*calc\(60px \+ 12px \+ var\(--safe-bottom\)\)/);
    expect(miniCss).toMatch(/bottom:\s*calc\(var\(--sticky-bar-h, calc\(96px \+ var\(--safe-bottom\)\)\) \+ 12px\)/);
  });
});
