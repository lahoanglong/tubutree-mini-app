import { expect, type Locator } from '@playwright/test';

export type Box = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>;
const sameBox = (a: Box, b: Box) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/**
 * Khung của phần tử khi đã đứng yên. Khung chờ kệ Mua lại được vẽ hai lần liền nhau (khung chờ của khối lười `PurchasedRailWait` ở home-lazy.tsx
 * rồi khung chờ của kệ thật, cùng testid, cùng chiều cao): đọc đúng lúc nút DOM bị thay thì `boundingBox()` ra null. Đọc lại tới khi có khung và
 * hai lần đọc liền nhau trùng nhau.
 */
export async function settledBox(locator: Locator): Promise<Box> {
  const seen: { prev: Box | null; box: Box | null } = { prev: null, box: null };
  await expect
    .poll(
      async () => {
        seen.prev = seen.box;
        seen.box = await locator.boundingBox();
        return seen.box !== null && seen.prev !== null && sameBox(seen.box, seen.prev);
      },
      { timeout: 10_000, intervals: [50, 100, 100, 250] },
    )
    .toBe(true);
  return seen.box!;
}
