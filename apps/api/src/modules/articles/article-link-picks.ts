/**
 * Liên kết chọn tay cho 23 bài Cẩm nang. Nút "Gợi ý liên kết" hiện các chỗ này trước chỗ máy tính ra; không nơi nào tự ghi vào bài.
 * `before` và `after` là chữ ngay hai bên cụm, tối đa 40 ký tự trong cùng khối: câu đã sửa thì chỗ đó tự rơi khỏi gợi ý.
 * Chữ trong bảng theo kiểu "hoà, khoẻ, thuỷ" của repo; bài có thể đặt dấu kiểu kia nên so với bài phải qua `newStyleTone`.
 */
export interface LinkPick {
  anchor: string;
  before: string;
  after: string;
  href: string;
  /** Bỏ cũng được: xếp cuối danh sách. */
  weak?: true;
  /** Không thuộc bảng chủ duyệt cho màn soạn (máy vốn tự tìm ra đích này) nên màn soạn không lấy từ đây; chỉ lệnh `articles:preview-links` dùng, để thử đủ bộ của bài. */
  auto?: true;
}

/** Cụm không được gắn liên kết ở bài này, và món không được gợi ý ở bất kỳ câu nào của bài. */
export interface LinkBan {
  phrase: string;
  href: string;
}

export const ARTICLE_LINK_PICKS: Readonly<Record<string, readonly LinkPick[]>> = {
  'thong-gio-va-bao-ho-khi-don-dep': [
    { anchor: 'giảm khô da khi làm lâu', before: 'Găng tay giúp ', after: '', href: '/cam-nang/da-tay-kho-ngua-khi-rua-chen-lau-don' },
    { anchor: 'Dọn nấm mốc', before: '', after: '', href: '/cam-nang/nam-moc-trong-nha-lau-sach-va-giu-kho', auto: true },
    { anchor: 'không bao giờ trộn các chất tẩy rửa với nhau', before: 'ntrol: luôn đọc hướng dẫn trên nhãn, và ', after: '. Thuốc tẩy gặp amoniac hoặc axit có thể', href: '/cam-nang/khong-tron-cac-chat-tay-rua-voi-nhau' },
    { anchor: 'cất chai đúng chỗ', before: 'Dọn xong đóng nắp, ', after: ', rửa tay.', href: '/cam-nang/cat-giu-chat-tay-rua-khi-nha-co-tre-nho' },
  ],
  'nuoc-rua-chen-nuot-nham-dinh-mat': [
    { anchor: 'cất giữ đúng cách', before: 'hai nước rửa chén với đồ uống, nên việc ', after: ' rất quan trọng.', href: '/cam-nang/cat-giu-chat-tay-rua-khi-nha-co-tre-nho' },
    { anchor: 'Thuốc tẩy trộn với giấm', before: 'ửa chén với các sản phẩm gia dụng khác. ', after: ' có thể tạo khí clo, thuốc tẩy trộn với ', href: '/cam-nang/khong-tron-cac-chat-tay-rua-voi-nhau', auto: true },
    { anchor: 'nạp lại từ can lớn', before: 'Khi ', after: ', nạp vào đúng chai gốc có nhãn và cất c', href: '/cam-nang/giam-nhua-dung-mot-lan-nap-lai-chai' },
  ],
  'nam-moc-trong-nha-lau-sach-va-giu-kho': [
    { anchor: 'đeo găng tay, kính bảo hộ và khẩu trang N-95', before: 'n chế hít và chạm vào nấm mốc: EPA nhắc ', after: ', không chạm tay trần vào chỗ mốc.', href: '/cam-nang/thong-gio-va-bao-ho-khi-don-dep', auto: true },
    { anchor: 'đọc nhãn', before: 'Chất tẩy rửa phù hợp với bề mặt; ', after: ' để biết cách pha với nước.', href: '/cam-nang/doc-nhan-san-pham-tay-rua' },
    { anchor: 'không bao giờ trộn dung dịch thuốc tẩy với chất tẩy chứa amoniac', before: 'ene, nitrile, polyurethane hoặc PVC, và ', after: ' vì có thể tạo khí độc. Hãy mở cửa thông', href: '/cam-nang/khong-tron-cac-chat-tay-rua-voi-nhau' },
  ],
  'khong-tron-cac-chat-tay-rua-voi-nhau': [
    { anchor: 'dọn nấm mốc', before: ' Môi trường Hoa Kỳ (EPA), khi hướng dẫn ', after: ', cũng nhắc: không bao giờ trộn dung dịc', href: '/cam-nang/nam-moc-trong-nha-lau-sach-va-giu-kho', auto: true },
    { anchor: 'đọc nhãn trước khi dùng', before: ' phần thường in nhỏ ở mặt sau chai, nên ', after: ' là bước không thể bỏ qua.', href: '/cam-nang/doc-nhan-san-pham-tay-rua' },
    { anchor: 'nước rửa chén', before: 'uốc tẩy: Poison Control nhắc không trộn ', after: ' với sản phẩm gia dụng khác.', href: '/cam-nang/nuoc-rua-chen-nuot-nham-dinh-mat', auto: true },
  ],
  'cat-giu-chat-tay-rua-khi-nha-co-tre-nho': [
    { anchor: 'nước rửa chén nuốt phải', before: 'Poison Control cho biết ', after: ' có thể gây buồn nôn, nôn hoặc tiêu chảy', href: '/cam-nang/nuoc-rua-chen-nuot-nham-dinh-mat' },
    { anchor: 'loại dành cho bé như nước giặt', before: 't sản phẩm. Mọi sản phẩm tẩy rửa, kể cả ', after: ' và bọt rửa bình sữa Pineboo hay nước la', href: '/cam-nang/giat-quan-ao-cho-be-co-can-nuoc-giat-rieng' },
    { anchor: 'đọc cảnh báo trên nhãn', before: 'p kín và cất ngoài tầm với của trẻ. Hãy ', after: ' từng chai và xem các sản phẩm ngay bên ', href: '/cam-nang/doc-nhan-san-pham-tay-rua' },
  ],
  'enzyme-trong-nuoc-giat-nuoc-rua-chen': [
    { anchor: 'đọc bảng thành phần', before: 'ho biết thành phần còn lại. Bạn vẫn cần ', after: ' để biết sản phẩm có hương liệu, chất tạ', href: '/cam-nang/doc-nhan-san-pham-tay-rua' },
    { anchor: 'để ngoài tầm với của trẻ', before: 'Cất kín, đúng chai gốc: đóng nắp, ', after: ', không đổ sang chai nước uống.', href: '/cam-nang/cat-giu-chat-tay-rua-khi-nha-co-tre-nho' },
    { anchor: 'can refill 10L để nạp lại chai', before: 'uwa3e thuộc dòng Fuwa3e Enzyme Cleaner, ', after: ', và gel rửa chén cho máy; thành phần và', href: '/tiet-kiem-refill' },
  ],
  'caffeine-moi-ngay-bao-nhieu-la-vua-moc-cua-efsa': [
    { anchor: 'cà phê hoà tan', before: 'Một gói ', after: ' hay một ly pha sẵn có thể chứa lượng ca', href: '/san-pham?category=cat-coffee' },
    { anchor: 'cà phê muối, cà phê sầu riêng', before: 'iêng của một sản phẩm nào. Tubu Tree có ', after: ' dạng gói tiện pha; nếu bao bì có ghi hà', href: '/cam-nang/qua-tet-ca-phe' },
  ],
  'cho-be-an-dau-phong-va-hat-khuyen-cao-cua-my': [
    { anchor: 'Rửa tay bằng xà phòng và nước', before: '', after: ' trước khi chuẩn bị đồ ăn cho bé, đặc bi', href: '/cam-nang/rua-tay-5-buoc-20-giay', auto: true },
    { anchor: 'Rửa sạch thớt, dao, bát và muỗng', before: '', after: ' giữa các món, để món của bé không lẫn t', href: '/cam-nang/rua-rau-cu-qua-truoc-khi-an' },
  ],
  'duong-hoa-dua-mat-hoa-dua-van-la-duong-tu-do': [
    { anchor: 'rau quả tươi', before: ' không tính vào nhóm này đường có trong ', after: ' và đường có sẵn trong sữa.', href: '/cam-nang/rua-rau-cu-qua-truoc-khi-an', weak: true },
    { anchor: 'thức ăn dặm của bé', before: 'o WHO, không nên thêm muối và đường vào ', after: ', và nên tránh thức ăn nhiều đường, muối', href: '/cam-nang/cho-be-an-dau-phong-va-hat-khuyen-cao-cua-my' },
  ],
  'da-tay-kho-ngua-khi-rua-chen-lau-don': [
    { anchor: 'dọn Tết', before: 'ùa hanh khô cuối năm, đúng lúc việc nhà ', after: ' nhiều nhất.', href: '/cam-nang/don-nha-don-tet-lich-don-tung-phong' },
    { anchor: 'Đọc thành phần', before: '', after: ' ghi trên mỹ phẩm hay xà phòng để xem có', href: '/cam-nang/huong-lieu-56-chat-ghi-nhan-chau-au', auto: true },
    { anchor: 'Rửa tay', before: '', after: ' xong thì lau khô nhẹ nhàng và thoa kem ', href: '/cam-nang/rua-tay-5-buoc-20-giay', auto: true },
  ],
  'giam-nhua-dung-mot-lan-nap-lai-chai': [
    { anchor: 'phân loại chai can', before: 'Rửa sạch, ', after: ' trước khi bỏ', href: '/doi-rac' },
    { anchor: 'ngoài tầm tay trẻ em', before: 'g? Can lớn cần chỗ khô ráo, thoáng mát, ', after: '.', href: '/cam-nang/cat-giu-chat-tay-rua-khi-nha-co-tre-nho' },
    { anchor: 'loại refill dạng can lớn', before: 'Với ', after: ', quy trình thường là rót từ can sang ch', href: '/tiet-kiem-refill' },
  ],
  've-sinh-binh-sua-va-do-an-uong-cho-be': [
    { anchor: 'xà phòng và nước trong 20 giây', before: 'Rửa tay bằng ', after: '.', href: '/cam-nang/rua-tay-5-buoc-20-giay', auto: true },
    { anchor: 'thành phần và cách dùng', before: 'eo, cùng bọt rửa tay cho bé. Bao bì ghi ', after: ' để bạn đối chiếu; không sản phẩm nào là', href: '/cam-nang/doc-nhan-san-pham-tay-rua' },
  ],
  'giat-quan-ao-cho-be-co-can-nuoc-giat-rieng': [
    { anchor: 'loại không hương', before: 'đổi sang loại dịu hơn dành cho bé, hoặc ', after: ' dành cho người lớn, nếu da bé có dấu hi', href: '/cam-nang/doc-nhan-san-pham-tay-rua' },
    { anchor: 'khăn quấn, chăn nhỏ', before: 'ếu máy cho phép, nhất là với đồ dày như ', after: '.', href: '/cam-nang/giat-chan-man-cuoi-nam', weak: true },
    { anchor: 'Cất nước giặt đóng nắp kín', before: '', after: ', ở nơi bé không với tới, kể cả loại dàn', href: '/cam-nang/cat-giu-chat-tay-rua-khi-nha-co-tre-nho' },
  ],
  'rua-rau-cu-qua-truoc-khi-an': [
    { anchor: 'Bắt đầu bằng đôi tay sạch', before: '', after: ' khi sơ chế rau củ quả tươi.', href: '/cam-nang/rua-tay-5-buoc-20-giay', auto: true },
    { anchor: 'Nước rửa chén vẫn rất hữu ích trong bếp', before: 'ng rửa bằng nước sạch theo cách ở trên. ', after: ', nhưng là để rửa thớt, dao, rổ rá và ch', href: '/cam-nang/enzyme-trong-nuoc-giat-nuoc-rua-chen' },
  ],
  'rua-tay-5-buoc-20-giay': [
    { anchor: 'chuẩn bị đồ ăn', before: 'Trước, trong và sau khi ', after: '; trước và sau khi ăn', href: '/cam-nang/rua-rau-cu-qua-truoc-khi-an' },
    { anchor: 'da kích ứng nhiều hơn', before: ' CDC còn lưu ý nước ấm hơn có thể khiến ', after: ' và tốn kém hơn cho môi trường.', href: '/cam-nang/da-tay-kho-ngua-khi-rua-chen-lau-don' },
  ],
  'doc-nhan-san-pham-tay-rua': [
    { anchor: 'Quy định (EU) 2023/1545', before: 'êu cầu ghi tên riêng trong mỹ phẩm theo ', after: ' có cả dầu bạc hà, dầu đàn hương và chiế', href: '/cam-nang/huong-lieu-56-chat-ghi-nhan-chau-au', auto: true },
    { anchor: 'viêm da tiếp xúc dị ứng', before: 'một số thành phần hương liệu có thể gây ', after: ' ở người đã nhạy cảm.', href: '/cam-nang/da-tay-kho-ngua-khi-rua-chen-lau-don' },
    { anchor: 'nước rửa chén', before: 'sẽ dùng sớm. Với món dùng hằng ngày như ', after: ', đọc kỹ một lần rồi nhớ cách dùng là đủ', href: '/cam-nang/nuoc-rua-chen-nuot-nham-dinh-mat', auto: true },
  ],
  'khong-khi-trong-nha-voc-xit-thom-nuoc-lau': [
    { anchor: 'cất xa tầm tay trẻ em', before: 'Đậy kín nắp sau mỗi lần dùng và ', after: ', thú cưng.', href: '/cam-nang/cat-giu-chat-tay-rua-khi-nha-co-tre-nho' },
    { anchor: 'Không trộn các sản phẩm tẩy rửa với nhau,', before: '', after: ' trừ khi nhãn hướng dẫn rõ.', href: '/cam-nang/khong-tron-cac-chat-tay-rua-voi-nhau' },
    { anchor: 'nước lau nội thất', before: 'sổ một lúc sau khi dùng xịt khử mùi hay ', after: '.', href: '/san-pham/lau-noi-that-o-to-fuwa3e-300ml-b202d9' },
  ],
  'huong-lieu-56-chat-ghi-nhan-chau-au': [
    { anchor: 'xịt thơm phòng', before: ' trường EU. Nước giặt, nước lau sàn hay ', after: ' thuộc nhóm hoá phẩm gia dụng, chịu sự đ', href: '/cam-nang/khong-khi-trong-nha-voc-xit-thom-nuoc-lau' },
    { anchor: '“chiết xuất từ thiên nhiên” trên bao bì', before: 'Bài học rút ra rất thực tế: dòng chữ ', after: ' tự nó chưa nói lên điều gì về khả năng ', href: '/cam-nang/doc-nhan-san-pham-tay-rua' },
    { anchor: 'viêm da tiếp xúc', before: ' Quốc gia Anh (NHS) cho biết cách phòng ', after: ' là tránh các tác nhân gây kích ứng hoặc', href: '/cam-nang/da-tay-kho-ngua-khi-rua-chen-lau-don' },
  ],
  'qua-tet-ca-phe': [
    { anchor: 'túi 20 gói', before: 'Le Plateau đóng hộp 10 gói, ngoài ra có ', after: ' cho người uống thường xuyên.', href: '/san-pham/ca-phe-sau-rieng-tui-20x20g-746f71', auto: true },
    { anchor: 'bao lì xì', before: 'Kèm thiệp viết tay và vài ', after: ' nếu người nhận có con nhỏ.', href: '/san-pham/bao-li-xi-tet-a62722' },
    { anchor: 'mốc tham khảo đến 400 mg mỗi ngày', before: 'An toàn Thực phẩm châu Âu (EFSA) đưa ra ', after: ' cho người lớn khoẻ mạnh nói chung, và đ', href: '/cam-nang/caffeine-moi-ngay-bao-nhieu-la-vua-moc-cua-efsa' },
  ],
  'qua-tet-cho-bo-me': [
    { anchor: 'mật hoa dừa cô đặc', before: 'Bố mẹ hay nấu nướng có thể thích một hũ ', after: ' hoặc đường hoa dừa Sokfarm hũ thuỷ tinh', href: '/san-pham/mat-hoa-dua-co-dac-sokfarm-b0d1de' },
    { anchor: 'đường hoa dừa và mật hoa dừa vẫn là đường', before: ' trong giỏ quà trông gọn và đẹp. Lưu ý: ', after: ', nên dùng điều độ như mọi loại đường kh', href: '/cam-nang/duong-hoa-dua-mat-hoa-dua-van-la-duong-tu-do' },
    { anchor: 'một giỏ quà nhỏ', before: 'uộc gọi hỏi han. Nếu muốn chuẩn bị thêm ', after: ', bạn có thể tham khảo Sữa hạt gạo lứt n', href: '/bo-qua-tang' },
  ],
  'giat-chan-man-cuoi-nam': [
    { anchor: 'vết mồ hôi, dầu da bám lâu', before: 'Để chăn bẩn quá lâu mới giặt: ', after: ' sẽ khó sạch hơn. Thay vỏ chăn đều đặn g', href: '/cam-nang/enzyme-trong-nuoc-giat-nuoc-rua-chen' },
    { anchor: 'nhà có trẻ nhỏ', before: 'Nếu ', after: ' hoặc người có làn da nhạy cảm, bạn có t', href: '/cam-nang/giat-quan-ao-cho-be-co-can-nuoc-giat-rieng' },
    { anchor: 'đỡ phải mua nhiều chai nhỏ', before: 'ờng, nên nhiều gia đình chọn can lớn để ', after: '. Tubu Tree có Nước giặt hương Bạc hà Fu', href: '/cam-nang/giam-nhua-dung-mot-lan-nap-lai-chai' },
  ],
  'don-nha-don-tet-lich-don-tung-phong': [
    { anchor: 'các điểm đổi rác lấy quà', before: 'tách riêng để bán ve chai hoặc mang đến ', after: '. Tranh thủ những ngày nắng để giặt chăn', href: '/doi-rac' },
    { anchor: 'bật quạt hút, mở cửa', before: 'ạch. Nhà tắm thường nhỏ và kín, nên hãy ', after: ' trong suốt lúc dọn. Ở phòng ngủ, phơi n', href: '/cam-nang/thong-gio-va-bao-ho-khi-don-dep' },
    { anchor: 'Không trộn chất tẩy rửa:', before: '', after: ' mỗi lần dùng một sản phẩm, tráng nước s', href: '/cam-nang/khong-tron-cac-chat-tay-rua-voi-nhau' },
  ],
  'cach-lau-ban-tho-ngay-tet': [
    { anchor: 'Rửa tay sạch', before: '', after: ' và lau khô tay để cầm đồ chắc chắn, khô', href: '/cam-nang/rua-tay-5-buoc-20-giay', auto: true },
    { anchor: 'mùi nước lau tan bớt', before: 'u khi lau, mở cửa cho thoáng một lúc để ', after: ', rồi mới thắp nhang và bày mâm ngũ quả.', href: '/cam-nang/khong-khi-trong-nha-voc-xit-thom-nuoc-lau' },
  ],
};

/** Câu quanh các cụm này nói công dụng (đồ của bé, da tay, đường): gắn món vào thành lời hứa của bài. */
export const ARTICLE_LINK_BANS: Readonly<Record<string, readonly LinkBan[]>> = {
  'giat-quan-ao-cho-be-co-can-nuoc-giat-rieng': [{ phrase: 'nước giặt cho bé', href: '/san-pham/nuoc-giat-cho-be-pineboo-500ml-3952e8' }],
  'da-tay-kho-ngua-khi-rua-chen-lau-don': [{ phrase: 'gel rửa chén cho máy', href: '/san-pham/gel-rua-chen-cho-may-fuwa3e-2000ml-ea1def' }],
  'duong-hoa-dua-mat-hoa-dua-van-la-duong-tu-do': [{ phrase: 'đường hoa dừa', href: '/san-pham/duong-hoa-dua-sokfarm-hu-thuy-tinh-150g-b67af3' }],
};

/** Tên hiện ở màn soạn của trang đích không phải bài, chủ đề hay sản phẩm. */
export const LINK_PAGES: Readonly<Record<string, string>> = {
  '/doi-rac': 'Đổi rác lấy quà',
  '/tiet-kiem-refill': 'Tiết kiệm với Refill',
  '/bo-qua-tang': 'Bộ quà tặng',
  '/san-pham?category=cat-coffee': 'Nhóm hàng Cà phê',
};

/** Dời dấu thanh về chữ cái thứ hai của vần oa, oe, uy ở cuối tiếng. Độ dài chuỗi (NFC) không đổi, nên vị trí tìm được dùng thẳng trên chữ gốc. */
export const newStyleTone = (text: string): string =>
  text.replace(/(?:[òóỏõọ][ae]|[ùúủũụ]y)(?!\p{L})/giu, (pair) => {
    const [vowel, tone] = pair[0]!.normalize('NFD');
    return vowel! + (pair[1]! + tone!).normalize('NFC');
  });

/** Bảng ghi slug lúc duyệt: bài đã đổi slug thì truyền kèm các slug cũ của nó, kẻo mất luật cấm. */
export const curatedLinks = (...slugs: readonly string[]): { picks: readonly LinkPick[]; bans: readonly LinkBan[] } => ({
  picks: slugs.flatMap((slug) => ARTICLE_LINK_PICKS[slug] ?? []).filter((p) => !p.auto),
  bans: slugs.flatMap((slug) => ARTICLE_LINK_BANS[slug] ?? []),
});
