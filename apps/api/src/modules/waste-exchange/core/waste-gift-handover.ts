/**
 * Luật duy nhất cho việc trao quà đổi rác tại KHO: quản trị viên, hoặc nhân viên nhóm KHO.
 * Dùng cho quầy kho (`fulfilAtDesk`), hàng chờ admin (`fulfilById`) và cờ hiện nút "Trao quà" trên quầy, để ba nơi không lệch nhau.
 * Điểm đối tác không qua luật này (nhân viên điểm trao theo cờ `giftHandoverEnabled` của điểm).
 */
export function canHandOverWarehouseGift(user: { role?: string | null; staffPermissions?: readonly string[] | null } | null | undefined): boolean {
  if (!user) return false;
  return user.role === 'ADMIN' || (user.role === 'STAFF' && (user.staffPermissions ?? []).includes('KHO'));
}
