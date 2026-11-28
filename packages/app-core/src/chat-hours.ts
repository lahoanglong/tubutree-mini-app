// Dòng giờ trực của nút hotline chạy lúc mở app; chữ màn Chat hỗ trợ (`support-copy.ts`) ở gói lười của Mini.

/** "08:00"/"21:00" (khung giờ chat.hours của /config/public) thành "8:00–21:00 mỗi ngày"; không đọc được thì null để ẩn dòng giờ trực. */
export function formatChatHours(hours: { start?: unknown; end?: unknown } | null | undefined): string | null {
  const clock = (v: unknown): string | null => {
    const m = typeof v === 'string' ? /^(\d{1,2}):(\d{2})$/.exec(v.trim()) : null;
    return m ? `${Number(m[1])}:${m[2]}` : null;
  };
  const start = clock(hours?.start);
  const end = clock(hours?.end);
  return start && end ? `${start}–${end} mỗi ngày` : null;
}
