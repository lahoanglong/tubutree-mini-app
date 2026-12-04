import { NextResponse, type NextRequest } from 'next/server';
import { isSafeShortLinkTarget } from '@/lib/short-link-target';

export const dynamic = 'force-dynamic';

const API_BASE = process.env.API_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001/api';
const CODE_SHAPE = /^[A-Za-z0-9]{10,16}$/;

const NO_INDEX = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
};

/** IP khách thật: phần tử CUỐI của X-Forwarded-For (proxy phía mình nối vào cuối; phần đầu do khách tự gửi nên không tin). */
function forwardedClient(req: NextRequest): string | undefined {
  const xff = req.headers.get('x-forwarded-for');
  const last = xff?.split(',').pop()?.trim();
  return last && /^[0-9a-fA-F:.]{2,64}$/.test(last) ? last : undefined;
}

function fail(status: number): NextResponse {
  return new NextResponse(status === 410 ? 'Link đã hết hạn hoặc bị thu hồi' : status === 429 || status === 503 ? 'Thử lại sau' : 'Không tìm thấy link', {
    status,
    headers: { ...NO_INDEX, 'Content-Type': 'text/plain; charset=utf-8', ...(status === 429 ? { 'Retry-After': '60' } : {}) },
  });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ code: string }> }): Promise<NextResponse> {
  const { code } = await ctx.params;
  if (!CODE_SHAPE.test(code)) return fail(404);
  const headers: Record<string, string> = { accept: 'application/json' };
  const token = process.env.THROTTLE_BYPASS_TOKEN;
  // Không token thì API không biết IP khách thật: mọi người dùng chung một khoá và 20 lượt trượt của kẻ dò khoá cả site. Thà báo lỗi tạm.
  if (!token) return fail(503);
  headers['x-throttle-bypass'] = token;
  const ip = forwardedClient(req);
  if (ip) headers['x-short-link-client'] = ip;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/short-links/resolve/${encodeURIComponent(code)}`, { headers, cache: 'no-store', signal: AbortSignal.timeout(5000) });
  } catch {
    return fail(404);
  }
  if (!res.ok) return fail(res.status === 410 || res.status === 429 ? res.status : 404);
  const body = (await res.json().catch(() => null)) as { url?: unknown } | null;
  if (!isSafeShortLinkTarget(body?.url)) return fail(404);
  return new NextResponse(null, { status: 302, headers: { ...NO_INDEX, Location: body.url } });
}
