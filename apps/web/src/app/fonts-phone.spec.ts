import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(join(__dirname, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const faces = (css: string) =>
  [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(({ 1: body = '' }) => ({
    family: /font-family:\s*'([^']+)'/.exec(body)?.[1],
    weight: /font-weight:\s*([\d ]+)/.exec(body)?.[1],
    file: /fonts\/([\w-]+\.woff2)/.exec(body)?.[1],
  }));

describe('phông ở khổ điện thoại', () => {
  const globals = read('globals.css');

  it('giống hệt Mini App: cùng tệp, cùng dải trọng lượng', () => {
    expect(faces(read('fonts-phone.css'))).toEqual(faces(read('../../../miniapp/src/css/fonts-mini.css')));
  });

  it('không cần tệp nào ngoài ba tệp layout.tsx đã tải trước', () => {
    const list = /const PRELOAD_FONTS = \[([\s\S]*?)\];/.exec(read('layout.tsx'))?.[1] ?? '';
    const preloaded = [...list.matchAll(/fonts\/([\w-]+\.woff2)/g)].map((m) => m[1]);
    expect(faces(read('fonts-phone.css')).map((f) => f.file).sort()).toEqual([...preloaded].sort());
  });

  it('hai bộ phông loại trừ nhau ở mốc md: không bề ngang nào thiếu phông hay tải cả hai', () => {
    expect(globals).toContain("@import './fonts-phone.css' not all and (min-width: 768px);");
    expect(globals).toContain("@import '@tubutree/design-tokens/src/fonts.css' (min-width: 768px);");
  });
});
