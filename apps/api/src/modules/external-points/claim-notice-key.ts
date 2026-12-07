/**
 * Khoá chống gửi trùng tin của một claim, theo CHU KỲ của claim: claim bị huỷ rồi mở lại được ghi `createdAt = now` (persist, REOPEN_CLAIM),
 * nên `claimId + createdAt` đổi theo từng lần mở lại. Nhờ vậy tin của chu kỳ sau không bị nuốt bởi khoá của chu kỳ trước,
 * còn gửi lại trong cùng chu kỳ vẫn một tin.
 */
export function claimNoticeKey(prefix: 'ext-pending' | 'ext-review' | 'ext-void' | 'ext-reverse', claimId: string, cycleAt: Date): string {
  return `${prefix}:${claimId}:${cycleAt.getTime()}`;
}
