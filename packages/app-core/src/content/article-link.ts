import routeMapJson from '../route-map.json';

interface RouteRow {
  miniapp: string;
  web?: string;
}

// Lane `ds` chỉ có ở bản dev: bài viết không được dẫn vào đó.
const ROWS = (routeMapJson.routes as { lane: string; items: RouteRow[] }[])
  .filter((g) => g.lane !== 'ds')
  .flatMap((g) => g.items)
  .filter((r): r is RouteRow & { web: string } => typeof r.web === 'string');

const SITE_ORIGIN = 'https://tubutree.com';

const split = (path: string): { segments: string[]; query: URLSearchParams } => {
  const [p = '', q = ''] = path.split('?', 2);
  return { segments: p.split('/').filter(Boolean), query: new URLSearchParams(q) };
};

/**
 * Link trong thân bài (viết cho web) → route Mini App, hoặc null nếu không dẫn được (khi đó Mini hiện chữ thường, không link).
 * Chỉ nhận đường dẫn gốc "/…" và `https://tubutree.com/…`; `//host`, `/\host`, giao thức khác, neo "#" đều null.
 * Bảng đối chiếu là route-map.json: dòng khớp query của link thắng dòng không query, đường tĩnh thắng đường có tham số.
 */
export function miniPathForWebHref(href: string): string | null {
  let rest: string;
  if (/^\/(?![/\\])/.test(href)) rest = href;
  else if (href === SITE_ORIGIN) rest = '/';
  else if (href.startsWith(`${SITE_ORIGIN}/`) || href.startsWith(`${SITE_ORIGIN}?`)) rest = href.slice(SITE_ORIGIN.length);
  else return null;

  // Trang một danh mục của web (`/danh-muc/<slug>`): Mini App lọc theo id, không theo slug, nên mở Danh mục chung thay vì mất liên kết.
  const input = split(rest.split('#', 1)[0]!.replace(/^\/danh-muc\/[^/?]+(?=\?|$)/, '/san-pham'));
  let best: { row: RouteRow & { web: string }; params: Record<string, string>; hasQuery: boolean; paramCount: number } | null = null;
  for (const row of ROWS) {
    const pattern = split(row.web);
    if (pattern.segments.length !== input.segments.length) continue;
    const params: Record<string, string> = {};
    const ok = pattern.segments.every((seg, i) => {
      const actual = input.segments[i]!;
      if (seg.startsWith(':')) {
        params[seg.slice(1)] = actual;
        return true;
      }
      return seg === actual;
    });
    if (!ok || ![...pattern.query].every(([k, v]) => input.query.get(k) === v)) continue;
    const cand = { row, params, hasQuery: [...pattern.query].length > 0, paramCount: Object.keys(params).length };
    if (!best || Number(cand.hasQuery) > Number(best.hasQuery) || (cand.hasQuery === best.hasQuery && cand.paramCount < best.paramCount)) best = cand;
  }
  if (!best) return null;
  const path = best.row.miniapp.replace(/:(\w+)/g, (whole, name: string) => best!.params[name] ?? whole);
  const query = best.hasQuery ? '' : input.query.toString();
  return query ? `${path}?${query}` : path;
}
