/** Số ngày đổi trả theo chính sách (cùng mặc định với khoá cấu hình `returns.window_days`). */
export const RETURN_WINDOW_DAYS = 7;

const SENTENCE_BREAK = /[.!?;\n\r•]+/;
const RETURN_SUBJECT = /(?:đổi\s*\/?\s*trả|hoàn\s+trả|trả\s+hàng|đổi\s+hàng)/u;
const DAYS = /(\d+)\s*ngày/gu;

/**
 * Câu nói về đổi trả mà hứa số ngày khác chính sách. Chỉ xét câu có cả chữ đổi trả và "N ngày"; hạn dùng, ngày giao... nằm ở câu khác thì không bị chặn.
 * Trả về từng câu sai kèm số ngày đúng, rỗng nếu ổn.
 */
export function returnWindowProblems(text: string, days: number = RETURN_WINDOW_DAYS): string[] {
  const out: string[] = [];
  for (const raw of text.normalize('NFC').split(SENTENCE_BREAK)) {
    const sentence = raw.replace(/\s+/g, ' ').trim();
    const lower = sentence.toLowerCase();
    if (sentence === '' || !RETURN_SUBJECT.test(lower)) continue;
    const wrong = [...lower.matchAll(DAYS)].map((m) => Number(m[1])).find((n) => n !== days);
    if (wrong === undefined) continue;
    const quoted = sentence.length > 80 ? `${sentence.slice(0, 77)}…` : sentence;
    out.push(`Câu nói đổi trả ghi ${wrong} ngày, chính sách là ${days} ngày: "${quoted}"`);
  }
  return out;
}
