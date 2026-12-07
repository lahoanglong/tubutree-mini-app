/** Câu báo khi chưa tải được thẻ thành viên số: có lý do thì nói kèm, không có thì câu đủ ý (không để câu cụt "…thành viên: "). */
export function memberCardErrorText(reason: string | null | undefined): string {
  const r = typeof reason === 'string' ? reason.trim() : '';
  return r ? `Chưa tải được mã thành viên: ${r}` : 'Chưa tải được mã thành viên.';
}
