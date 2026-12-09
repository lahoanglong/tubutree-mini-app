import type { Page } from '@playwright/test';

/**
 * Lối tắt Trang chủ (tubu-w68-03): trong `shortcut-grid` có một dòng nhắc "Đổi rác lấy quà" rộng hết khung (`home-recycle-row`, `data-pillar="recycle"`)
 * rồi MỘT hàng đúng 4 ô cùng cỡ: ba lối vào hệ sinh thái đầu và ô "Thêm". Đổi rác không bao giờ là ô của hàng. Không còn thẻ chính hay ô phụ (`data-tier`).
 * `retail: false` = không có suất Giờ vàng nào: ô Giờ vàng bị bỏ, lối kế tiếp lên lưới (hàng vẫn đủ 4 ô).
 * Đo hình học thật trên trình duyệt; trả về danh sách lỗi (rỗng = đúng). Dùng chung cho Mini App (375/360/320) và web điện thoại.
 */
export async function homeHierarchyProblems(
  page: Page,
  { retail = true, recycleTitle = 'Đổi rác lấy quà' }: { retail?: boolean; recycleTitle?: string } = {},
): Promise<string[]> {
  return page.evaluate(
    ({ retail, recycleTitle }) => {
      const grid = document.querySelector<HTMLElement>('[data-testid="shortcut-grid"]');
      if (!grid) return ['không có shortcut-grid'];
      const rect = (el: Element) => el.getBoundingClientRect();
      const cells = Array.from(grid.querySelectorAll<HTMLElement>('.tubu-shortcut-cell'));
      const recycleRow = grid.querySelector<HTMLElement>('[data-testid="home-recycle-row"][data-pillar="recycle"]');
      const problems: string[] = [];
      // Trang chủ web Super-App (09/12): lưới 8 icon dịch vụ nhanh 2 hàng × 4 cột (`service-grid`) thay hàng 4 ô; Mini App vẫn giữ hàng 4 ô ở nhánh dưới.
      const service = grid.querySelector<HTMLElement>('[data-testid="service-grid"]');
      if (service) {
        const sc = Array.from(service.querySelectorAll<HTMLElement>('.tubu-shortcut-cell'));
        if (!recycleRow) problems.push('thiếu dòng Đổi rác (home-recycle-row) trong shortcut-grid');
        if (sc.length !== 8) problems.push(`số ô: ${sc.length} (cần đúng 8: lưới dịch vụ 2×4)`);
        const rows = new Set(sc.map((el) => Math.round(rect(el).top)));
        if (rows.size !== 2) problems.push(`lưới dịch vụ ${rows.size} hàng (cần đúng 2)`);
        const w = sc.map((e) => Math.round(rect(e).width));
        const h = sc.map((e) => Math.round(rect(e).height));
        if (w.length && Math.max(...w) - Math.min(...w) > 1) problems.push(`ô không cùng rộng: ${Math.min(...w)}–${Math.max(...w)}px`);
        if (h.length && Math.max(...h) - Math.min(...h) > 1) problems.push(`ô không cùng cao: ${Math.min(...h)}–${Math.max(...h)}px`);
        for (const el of sc) {
          const r = rect(el);
          const name = el.dataset.service || 'ô';
          if (r.height < 44 || r.width < 44) problems.push(`${name}: vùng chạm ${Math.round(r.width)}×${Math.round(r.height)} dưới 44px`);
          if (r.right > window.innerWidth + 0.5 || r.left < -0.5) problems.push(`${name}: tràn khỏi màn (${Math.round(r.left)}..${Math.round(r.right)} / ${window.innerWidth})`);
          if (el.scrollWidth > el.clientWidth + 1) problems.push(`${name}: nội dung tràn ngang ${el.scrollWidth} > ${el.clientWidth}`);
        }
        for (const label of Array.from(service.querySelectorAll<HTMLElement>('[data-shortcut-label]'))) {
          if (label.scrollHeight > label.clientHeight + 1) problems.push(`${label.textContent}: nhãn bị cắt`);
        }
        if (recycleRow) {
          const rr = rect(recycleRow);
          if (rr.height < 44) problems.push(`dòng Đổi rác: vùng chạm dưới 44px (${Math.round(rr.height)})`);
          if (recycleRow.scrollWidth > recycleRow.clientWidth + 1) problems.push('dòng Đổi rác: nội dung tràn ngang');
          if (rr.bottom > Math.min(...sc.map((el) => rect(el).top)) + 0.5) problems.push('dòng Đổi rác không nằm trên lưới dịch vụ');
        }
        return problems;
      }
      if (grid.querySelector('[data-tier]')) problems.push('còn thẻ chính/ô phụ (data-tier) của lưới ba tầng cũ');
      if (!recycleRow) problems.push('thiếu dòng Đổi rác (home-recycle-row) trong shortcut-grid');
      if (cells.length !== 4) problems.push(`số ô: ${cells.length} (cần đúng 4: 3 lối vào + Thêm)`);
      if (cells.some((el) => el.dataset.pillar === 'recycle')) problems.push('Đổi rác còn là ô của hàng (phải là dòng riêng phía trên)');
      if (cells.some((el) => el.dataset.shortcut)) problems.push('lối tắt phụ lên hàng (phải nằm trong hộp Thêm)');
      const pillars = cells.map((el) => el.dataset.pillar ?? '');
      const wantPillars = retail ? ['retail', 'garden', 'groupBuy', ''] : ['garden', 'groupBuy', 'subscription', ''];
      if (cells.length === 4 && pillars.join('|') !== wantPillars.join('|')) problems.push(`thứ tự ô: ${pillars.map((p) => p || 'Thêm').join(', ')} (cần ${wantPillars.map((p) => p || 'Thêm').join(', ')})`);
      if (problems.length || !recycleRow) return problems;

      const title = recycleRow.querySelector('.tubu-recycle-row-title')?.textContent?.trim();
      if (title !== recycleTitle) problems.push(`tiêu đề dòng Đổi rác: "${title}" (cần "${recycleTitle}")`);

      const tops = new Set(cells.map((el) => Math.round(rect(el).top)));
      if (tops.size > 1) problems.push(`hàng ô ${tops.size} dòng (cần đúng 1): top ${Array.from(tops).join(', ')}px`);
      const widths = cells.map((e) => Math.round(rect(e).width));
      const heights = cells.map((e) => Math.round(rect(e).height));
      if (Math.max(...widths) - Math.min(...widths) > 1) problems.push(`ô không cùng rộng: ${Math.min(...widths)}–${Math.max(...widths)}px`);
      if (Math.max(...heights) - Math.min(...heights) > 1) problems.push(`ô không cùng cao: ${Math.min(...heights)}–${Math.max(...heights)}px`);

      // Dòng Đổi rác nằm trên hàng ô và rộng bằng cả hàng (không thua quá 1px mỗi bên so với mép ngoài của ô đầu và ô cuối).
      const row = rect(recycleRow);
      const left = Math.min(...cells.map((el) => rect(el).left));
      const right = Math.max(...cells.map((el) => rect(el).right));
      if (row.bottom > Math.min(...cells.map((el) => rect(el).top)) + 0.5) problems.push(`dòng Đổi rác không nằm trên hàng ô (đáy ${Math.round(row.bottom)}px, ô bắt đầu ${Math.round(Math.min(...cells.map((el) => rect(el).top)))}px)`);
      if (row.width < right - left - 2) problems.push(`dòng Đổi rác không rộng hết hàng: ${Math.round(row.width)}px < ${Math.round(right - left)}px`);
      if (row.height < 44) problems.push(`dòng Đổi rác: vùng chạm ${Math.round(row.width)}×${Math.round(row.height)} dưới 44px`);
      if (row.right > window.innerWidth + 0.5 || row.left < -0.5) problems.push(`dòng Đổi rác tràn khỏi màn (${Math.round(row.left)}..${Math.round(row.right)} / ${window.innerWidth})`);
      if (recycleRow.scrollWidth > recycleRow.clientWidth + 1) problems.push(`dòng Đổi rác: nội dung tràn ngang ${recycleRow.scrollWidth} > ${recycleRow.clientWidth}`);

      for (const el of cells) {
        const r = rect(el);
        const name = el.dataset.pillar || 'more';
        if (r.height < 44 || r.width < 44) problems.push(`${name}: vùng chạm ${Math.round(r.width)}×${Math.round(r.height)} dưới 44px`);
        if (r.right > window.innerWidth + 0.5 || r.left < -0.5) problems.push(`${name}: tràn khỏi màn (${Math.round(r.left)}..${Math.round(r.right)} / ${window.innerWidth})`);
        if (el.scrollWidth > el.clientWidth + 1) problems.push(`${name}: nội dung tràn ngang ${el.scrollWidth} > ${el.clientWidth}`);
      }
      for (const label of Array.from(grid.querySelectorAll<HTMLElement>('[data-shortcut-label]'))) {
        if (label.scrollHeight > label.clientHeight + 1) problems.push(`${label.textContent}: nhãn bị cắt (${label.scrollHeight}px nội dung trong ${label.clientHeight}px)`);
        const words = (label.textContent ?? '').trim().split(/\s+/).length;
        if (words > 3) problems.push(`${label.textContent}: nhãn ${words} chữ (tối đa 2 từ ghép)`);
      }
      return problems;
    },
    { retail, recycleTitle },
  );
}
