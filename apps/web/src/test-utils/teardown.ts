/**
 * Gỡ mọi cây React do test dựng trước khi vitest dọn jsdom: cây còn gắn thì một lượt vẽ về muộn đọc `window` đã mất
 * ("ReferenceError: window is not defined", cả lượt đỏ dù mọi ca đạt). Gỡ ở cuối tệp, không sau từng ca, để ca dùng chung một cây vẫn chạy.
 */
import { act, type ReactNode } from 'react';
import { createRoot, hydrateRoot, type HydrationOptions, type Root } from 'react-dom/client';
import { afterAll } from 'vitest';

const mounted: Array<{ root: Root; container: Element }> = [];
// Giữ bản thật: ca có thể để lại đồng hồ giả.
const realImmediate = setImmediate;

afterAll(async () => {
  if (mounted.length === 0) return;
  // Một cây ném lỗi lúc gỡ không được giữ các cây sau ở lại; lỗi đầu tiên vẫn ném ra sau cùng.
  const failures: unknown[] = [];
  for (const { root, container } of mounted.splice(0)) {
    try {
      act(() => root.unmount());
    } catch (e) {
      failures.push(e);
    }
    container.remove();
  }
  // Việc React đã xếp vào hàng đợi trước khi gỡ chạy nốt khi `window` còn.
  await new Promise<void>((resolve) => realImmediate(() => resolve()));
  if (failures.length > 0) throw failures[0];
});

function track(root: Root, container: Element): Root {
  mounted.push({ root, container });
  return root;
}

export function createTestRoot(container: Element): Root {
  return track(createRoot(container), container);
}

export function hydrateTestRoot(container: Element, node: ReactNode, options?: HydrationOptions): Root {
  return track(hydrateRoot(container, node, options), container);
}
