import { describe, expect, it } from 'vitest';
import { restructureCss } from './build-css-restructure';

describe('restructureCss', () => {
  it('gộp luật kề nhau cùng nội dung', () => {
    expect(restructureCss('.a{color:red}.b{color:red}')).toBe('.a,.b{color:red}');
  });

  it('giữ khai báo dự phòng của trình duyệt cũ (dvh sau vh, tiền tố -webkit-)', () => {
    const out = restructureCss('.a{height:100vh;height:100dvh;display:-webkit-box;display:flex}');
    expect(out).toContain('height:100vh');
    expect(out).toContain('height:100dvh');
    expect(out).toContain('display:-webkit-box');
    expect(out).toContain('display:flex');
  });

  it('luật sau vẫn thắng: giá trị cuối của .a là màu xanh (csso viết #00f)', () => {
    expect(restructureCss('.a{color:red}.b{margin:0}.a{color:blue}')).toBe('.b{margin:0}.a{color:#00f}');
  });
});
