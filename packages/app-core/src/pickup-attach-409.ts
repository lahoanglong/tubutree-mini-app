/**
 * Recognises the server's code-less 409 sentence when the attached pickup request changed between the quote and the order ("Phiếu thu … vừa thay đổi",
 * "Yêu cầu thu … đã hết hạn"). Matches BOTH the old wording ("thu rác") and the new one ("thu đồ tái chế") so the API and the apps need not ship together;
 * drop the old branch once every API speaks the new wording.
 *
 * Lives in its own tiny module (not in waste-copy.ts) on purpose: /thanh-toan only needs this one regex, and importing it from waste-copy.ts pulled the
 * whole 20 KB copy table into that route's first-load chunk (+3.5 KB gzip over the budget).
 */
export const PICKUP_ATTACH_409_RE = /thu (rác|đồ tái chế)/i;
