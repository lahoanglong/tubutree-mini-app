/** Thể lệ là chữ thuần do admin soạn: dòng đề mục được in đậm, chữ giữ nguyên từng ký tự. */
export function wasteRulesLines(text: string): { text: string; heading: boolean }[] {
  return text.split('\n').map((line) => {
    const t = line.trim();
    const numbered = /^\d{1,2}\.\s/.test(t) && !/[.:;,]$/.test(t);
    const shouted = !t.startsWith('-') && /\p{Lu}{2}/u.test(t) && !/[\p{Ll}\d]/u.test(t);
    return { text: line, heading: t.length <= 60 && (numbered || shouted) };
  });
}
