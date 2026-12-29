import { test } from './support/mock-api';
import { seedSession } from './support/a11y-buyer';
import { expectMissionsWithinTwoLines, mockMissions } from './support/signed-in-layout';
import { mockTourWorld, tourUser } from './support/tour-world';

test.use({ browserName: 'webkit' });

// 3: mật độ điểm ảnh của iPhone. 1: màn hình máy tính, chữ bị bắt vào lưới điểm ảnh nên rộng hơn; chỉ in số đo để so.
for (const scale of [3, 1]) {
  test.describe(`WebKit x${scale}`, () => {
    test.use({ deviceScaleFactor: scale });
    for (const width of [360, 390]) {
      test(`Quay quà ${width}: mỗi nhiệm vụ tối đa hai dòng chữ`, async ({ page, api }) => {
        await seedSession(page);
        mockTourWorld(api, tourUser('CUSTOMER'));
        api.get('/auth/me', { ...tourUser('CUSTOMER'), ownsBrand: false });
        await page.setViewportSize({ width, height: 844 });
        mockMissions(api);
        await page.goto('/quay-qua');
        const checked = expectMissionsWithinTwoLines(page).then(() => null, (e: Error) => e);
        const failure = await checked;
        const rows = await page.getByRole('region', { name: 'Nhiệm vụ', exact: true }).getByRole('listitem').evaluateAll((items) =>
          items.map((li) =>
            Array.from(li.firstElementChild!.children[1]!.children).map((el) => {
              const range = document.createRange();
              range.selectNodeContents(el);
              const r = el.getBoundingClientRect();
              return `${el.textContent}: chữ ${range.getBoundingClientRect().width.toFixed(2)} hộp ${r.width.toFixed(2)} y${Math.round(r.top)}`;
            }).join(' | '),
          ),
        );
        console.log(`DO x${scale} ${width}\n${rows.map((r) => `DO ${r}`).join('\n')}`);
        if (failure && scale === 3) throw failure;
      });
    }
  });
}
