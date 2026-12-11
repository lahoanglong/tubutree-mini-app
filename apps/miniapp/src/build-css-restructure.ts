import { minify } from 'csso';
import type { Plugin } from 'vite';

/**
 * Bước nén CSS cuối của bản build: esbuild chỉ bỏ khoảng trắng, còn csso gộp khai báo trùng và các luật kề nhau cùng nội dung (~1,7% tổng CSS).
 * Chạy sau mọi bước cắt CSS khác. Chỉ đổi nội dung tệp `.css` đã phát; tên tệp giữ nguyên.
 */
export function restructureCss(css: string): string {
  return minify(css, { restructure: true }).css;
}

export function restructureCssPlugin(): Plugin {
  return {
    name: 'tubu:css-restructure',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        for (const item of Object.values(bundle)) {
          if (item.type === 'asset' && item.fileName.endsWith('.css') && typeof item.source === 'string') item.source = restructureCss(item.source);
        }
      },
    },
  };
}
