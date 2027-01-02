/** Số ngày đổi trả theo chính sách (cùng mặc định với khoá cấu hình `returns.window_days`). */
export const RETURN_WINDOW_DAYS = 7;

// Tách câu ở dấu chấm, phẩy, chấm phẩy, xuống dòng, gạch đầu dòng: số ngày của việc khác (giao, hoàn tiền, hạn dùng) nằm ở mệnh đề khác.
const SENTENCE_BREAK = /[.,!?;\n\r•]+/;
const RETURN_SUBJECT = /(?:đổi\s*\/?\s*(?:và\s+)?trả|hoàn\s+trả|trả\s+hàng|đổi\s+hàng)/u;
const DAYS = /(\d+)\s*ngày/gu;

/** Bỏ thẻ HTML (thành khoảng trắng hoặc ngắt câu), &nbsp;, rồi nối "15\nngày" thành "15 ngày" trước khi tách câu. */
function plain(text: string): string {
  return text
    .normalize('NFC')
    .replace(/<\/(?:p|li|div|h\d|ul|ol|tr)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;|\u00a0/gi, ' ')
    .replace(/(\d)\s*\n\s*(ngày)/giu, '$1 $2');
}

/**
 * Câu nói về đổi trả mà hứa số ngày khác chính sách. Chỉ xét câu có cả chữ đổi trả và "N ngày"; hạn dùng, ngày giao... nằm ở câu khác thì không bị chặn.
 * Trả về từng câu sai kèm số ngày đúng, rỗng nếu ổn.
 */
export function returnWindowProblems(text: string, days: number = RETURN_WINDOW_DAYS): string[] {
  const out: string[] = [];
  for (const raw of plain(text).split(SENTENCE_BREAK)) {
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
