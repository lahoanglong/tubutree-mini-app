import { fillTemplate } from './copy-template';

/**
 * Chữ của mini game Vườn Xanh (`arcade.*`), tách khỏi `SHOP_COPY` như `ARCADE_MINI_COPY`: chỉ màn chơi dùng, nên gói đầu của trang mua sắm
 * không mang bảng này. Cùng luật chữ (`FORBIDDEN_TERMS`, ngân sách độ dài ở `SHOP_COPY_MAX`) do `arcade-copy.spec.ts` kiểm. Điền mẫu bằng `fillArc`.
 */
export const ARCADE_COPY: Record<string, string> = {
  // Mini game Vườn Xanh (W164): sảnh, hai game canvas dùng chung Mini và web, huy hiệu khung giờ. Tip và tên vật phẩm nằm ở `arcade/`.
  'arcade.hub.title': 'Mini game',
  'arcade.hub.sub': 'Chơi vui, nhận Giọt nước vào Vườn',
  'arcade.dew.title': 'Hứng Sương Tinh Khiết',
  'arcade.dew.desc': 'Kéo chiếc lá hứng sương, né hoá chất. 40 giây.',
  'arcade.dew.how': 'Kéo lá sang trái, phải để hứng sương. Né hoá chất, bụi mịn kẻo mất tim.',
  // Áo Noel (`theme.seasonal` = christmas): hộp quà đỏ là món 30 điểm sẵn có, gấp 3 bông tuyết 10 điểm; luật và điểm không đổi.
  'arcade.dew.xmasTitle': 'Hứng Bông Tuyết & Hộp Quà Xanh',
  'arcade.dew.xmasHow': 'Kéo xe trượt hứng tuyết và quà đỏ (x3 điểm). Né hoá chất, bụi mịn kẻo mất tim.',
  'arcade.dew.keys': 'Bàn phím: mũi tên trái, phải để di chuyển chiếc lá.',
  'arcade.dew.aria': 'Hứng Sương Tinh Khiết: kéo hoặc dùng mũi tên trái, phải để di chuyển chiếc lá hứng sương',
  'arcade.rush.title': 'Phân Loại Vỏ Chai Thần Tốc',
  'arcade.rush.desc': 'Đưa từng món về đúng trạm. 45 giây.',
  'arcade.rush.how': 'Vuốt hoặc chạm trạm: trái Thu Hồi, phải Châm Đầy, xuống Ủ Phân. Sai trừ 2 giây.',
  'arcade.rush.keys': 'Bàn phím: mũi tên trái, phải, xuống để chọn trạm.',
  'arcade.rush.aria': 'Phân Loại Vỏ Chai Thần Tốc: chạm trạm hoặc dùng mũi tên trái, phải, xuống để chọn trạm cho món đang hiện',
  'arcade.station.return': 'Trạm Thu Hồi Đổi Quà TubuTree',
  'arcade.station.return.short': 'Thu hồi',
  'arcade.station.return.sub': 'Vỏ chai nước giặt, nước rửa chén TubuTree rỗng sạch',
  'arcade.station.refill': 'Trạm Châm Đầy Túi Refill',
  'arcade.station.refill.short': 'Châm đầy',
  'arcade.station.refill.sub': 'Chai thuỷ tinh, bình vòi dùng lại',
  'arcade.station.compost': 'Ủ Phân Hữu Cơ',
  'arcade.station.compost.short': 'Ủ phân',
  'arcade.station.compost.sub': 'Bã bồ hòn, vỏ cam chanh, lá khô',
  'arcade.window.SUONG_SOM': 'Khung Giờ Sương Sớm',
  'arcade.window.MUA_RAO': 'Mưa Rào Tối',
  'arcade.badge.label': '🌤️ Khung Giờ Sương Sớm (06:30–09:00) & 🌧️ Mưa Rào Tối (20:00–22:00): +1 lượt thưởng Game',
  'arcade.badge.active.SUONG_SOM': 'Đang là Khung Giờ Sương Sớm: hôm nay có thêm 1 lượt thưởng Game',
  'arcade.badge.active.MUA_RAO': 'Đang là Mưa Rào Tối: hôm nay có thêm 1 lượt thưởng Game',
  'arcade.badge.next.SUONG_SOM': 'Khung tiếp theo: Khung Giờ Sương Sớm từ 06:30',
  'arcade.badge.next.MUA_RAO': 'Khung tiếp theo: Mưa Rào Tối từ 20:00',
  // Chữ vẽ trong canvas (HUD) và chữ chạm của lớp phủ.
  'arcade.hud.score': 'Điểm {n}',
  'arcade.hud.time': '{n}s',
  'arcade.hud.combo': 'Combo x{n}',
  'arcade.hud.magnet': 'Nam châm {n}s',
  'arcade.hud.fever': 'Fever Xanh x2',
  'arcade.hud.wrong': 'Sai −2s',
  'arcade.hud.late': 'Quá hạn −1s',
  'arcade.play': 'Chơi',
  'arcade.tryPlay': 'Chơi thử',
  'arcade.playAgain': 'Chơi lại',
  'arcade.close': 'Đóng',
  'arcade.pause': 'Tạm dừng',
  'arcade.resume': 'Tiếp tục',
  'arcade.best': 'Kỷ lục {n}',
  'arcade.newBest': 'Kỷ lục mới',
  'arcade.result.title': 'Kết quả ván chơi',
  'arcade.result.score': 'Bạn đạt {n} điểm',
  'arcade.result.water': 'Nhận {n} Giọt nước vào Vườn',
  'arcade.result.points': '+{n} Điểm Xanh',
  'arcade.result.used': 'Đã dùng {n}/{m} lượt thưởng hôm nay',
  'arcade.result.window': 'Nhờ khung giờ thưởng, hôm nay bạn có thêm 1 lượt',
  'arcade.result.capped': 'Hết lượt thưởng hôm nay, bạn vẫn phá kỷ lục được 🌿',
  'arcade.result.tooFast': 'Ván này chưa tính thưởng vì hai ván cách nhau quá gần. Bạn chơi lại sau ít phút nhé.',
  'arcade.result.disabled': 'Phần thưởng mini game đang tạm nghỉ, kỷ lục của bạn vẫn được lưu',
  'arcade.result.notReal': 'Liên kết Zalo để các ván sau nhận Giọt nước',
  'arcade.result.error': 'Chưa lưu được ván này. Bạn thử lại nhé.',
  'arcade.result.lowScore': 'Ván này chưa đủ điểm để nhận thưởng. Chơi thêm một ván nhé 🌿',
  'arcade.result.invalid': 'Chưa lưu được điểm ván này vì ván chưa hợp lệ. Bạn chơi lại một ván nhé.',
  // 409 mã ván đã dùng: có thể lần gửi trước đã ghi mà phản hồi bị mất, cũng có thể một ván khác ghi sau vượt mặt ván này. Không phải lỗi của khách và
  // không biết chắc ván này đã vào sổ hay chưa, nên không nói "chưa hợp lệ" mà cũng không nói "đã được ghi"; số mới đã được làm mới để khách tự xem.
  'arcade.result.replayed': 'Ván này không ghi thêm. Giọt nước và Điểm Xanh đã được làm mới.',
  'arcade.guest.login': 'Đăng nhập để lưu kỷ lục và nhận ngay {n} Giọt nước vào Vườn',
  'arcade.guest.demo': 'Bạn đang chơi thử, kỷ lục lưu trên máy này',
  'arcade.pending.saved': 'Đã lưu ván vừa chơi: {n} điểm',
};

/** Như `fillCopy` cho khoá `arcade.*`: khoá lạ hoặc thiếu biến thì ném lỗi (lỗi của người viết mã, bắt ở test). */
export function fillArc(key: string, vars: Record<string, string | number> = {}): string {
  if (!Object.prototype.hasOwnProperty.call(ARCADE_COPY, key)) throw new Error(`arcade-copy: không có khoá "${key}"`);
  return fillTemplate(ARCADE_COPY[key]!, vars, key);
}
