/** Phần `fetch` mà Turnstile và Resend dùng; test tiêm bản giả qua WEB_LOGIN_FETCH, không bao giờ gọi Cloudflare/Resend thật. */
export type WebLoginFetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export const WEB_LOGIN_FETCH = Symbol('WEB_LOGIN_FETCH');

export const defaultWebLoginFetch: WebLoginFetch = (url, init) => fetch(url, init);

/** POST JSON có hạn chờ: quá hạn thì huỷ kết nối và ném lỗi "quá N giây". Trả mã HTTP và thân dạng chữ. */
export async function postJson(
  fetchImpl: WebLoginFetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; text: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctrl.signal });
    return { ok: res.ok, status: res.status, text: await res.text().catch(() => '') };
  } catch (err) {
    if (ctrl.signal.aborted) throw new Error(`quá ${Math.round(timeoutMs / 1000)} giây không trả lời`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
