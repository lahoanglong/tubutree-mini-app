// @vitest-environment jsdom
import { afterAll, describe, expect, it } from 'vitest';
import { useEffect } from 'react';

let cleaned = 0;

// Đăng ký TRƯỚC khi nạp helper: hook chạy kiểu stack nên ca kiểm này đứng sau bước gỡ cây của helper.
afterAll(() => {
  expect(cleaned, 'cây chưa được gỡ trước khi jsdom bị dọn').toBe(2);
  expect(document.body.childElementCount).toBe(0);
});

const { render } = await import('./dom');

function Probe() {
  useEffect(() => () => void cleaned++, []);
  return <p>còn gắn</p>;
}

describe('render', () => {
  it('ca không tự gỡ cây', () => {
    render(<Probe />);
    render(<Probe />);
    expect(document.body.childElementCount).toBe(2);
  });
});
