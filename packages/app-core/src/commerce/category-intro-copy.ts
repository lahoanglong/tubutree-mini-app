/**
 * Chữ giới thiệu cuối trang danh mục của web (`/danh-muc/<slug>`) và chủ đề Cẩm nang đi kèm, theo slug danh mục. Chỉ trang máy chủ đọc bảng này:
 * để riêng khỏi `WEB_ONLY_COPY` vì bảng đó nằm trong JS trình duyệt. Danh mục không có dòng ở đây thì trang không vẽ khối giới thiệu.
 */
export interface CategoryAbout {
  /** 80–150 chữ; chỉ nêu điều kiểm được ở trang sản phẩm, không hứa công dụng. */
  intro: string;
  /** Slug chủ đề Cẩm nang; trang lấy tối đa 3 bài mới nhất. */
  guideTopic: string;
}

export const CATEGORY_ABOUT: Readonly<Record<string, CategoryAbout>> = {
  'my-pham-thien-nhien': {
    intro:
      'Nhóm này có nước, dầu và sữa rửa mặt, mặt nạ bơ, son dưỡng của Pơ Lang, cùng các món chăm sóc da có sâm của Visante. Bạn nên bắt đầu từ bước rửa mặt vì dùng mỗi ngày, quen rồi mới thêm mặt nạ hay món dưỡng khác. Mỗi trang sản phẩm ghi thành phần, dung tích và cách dùng để bạn so trước khi chọn. Nguyên liệu từ cây cỏ vẫn có thể không hợp với một số người, nên lần đầu hãy thử một ít ở mặt trong cổ tay và chờ một ngày. Da đang mẩn đỏ hay rát thì tạm ngưng món mới và hỏi bác sĩ trước.',
    guideTopic: 'toc-da-dau',
  },
  'tay-rua-sinh-hoc': {
    intro:
      'Nước rửa chén, nước giặt, nước lau sàn, nước rửa tay và đồ vệ sinh nhà tắm của Fuwa3e, cùng nước giặt và nước rửa bình sữa của Pineboo. Bạn chọn theo việc cần làm trong nhà trước, rồi chọn mùi: quế, sả chanh, bạc hà hay cam tuỳ món. Một số món có can lớn để nạp lại chai cũ, tiện cho nhà đông người và bớt vỏ chai phải bỏ. Khi dùng, hãy pha đúng lượng ghi trên nhãn, đeo găng nếu da tay dễ khô và không trộn với thuốc tẩy hay chất tẩy rửa khác. Nhà có trẻ nhỏ thì đậy kín nắp và cất chai trên cao.',
    guideTopic: 'da-tay-rua-chen',
  },
  'cho-be': {
    intro:
      'Đồ tắm gội, nước giặt, nước rửa bình sữa và xịt tràm của Pineboo, tắm gội cho bé của Visante, đường, mật và nước tương hoa dừa của Sokfarm cho bé đã ăn cùng gia đình. Khi chọn, bạn xem độ tuổi ghi trên nhãn trước, rồi mới tới mùi và dung tích. Với món dùng trên da, hãy thử một ít ở tay bé và chờ một ngày. Bình sữa và đồ ăn uống của bé cần tráng lại thật kỹ bằng nước sạch sau khi rửa. Đường và mật hoa dừa vẫn là đường, nên chỉ nêm một ít. Bé có da nhạy cảm hoặc từng dị ứng thì hỏi bác sĩ trước khi đổi sản phẩm.',
    guideTopic: 'me-va-be',
  },
  'cham-soc-ca-nhan': {
    intro:
      'Dầu gội, dầu xả, ủ tóc, sữa tắm và gel tắm của Pơ Lang, Visante và Fuselab, cùng xịt thơm miệng Mộc Nam. Đây là những món dùng mỗi ngày, nên bạn cứ chọn theo mùi mình thích và dung tích vừa với số người trong nhà. Với tóc, có thể lấy dầu gội và dầu xả cùng dòng để mùi không lẫn nhau, rồi thêm ủ tóc khi cần. Mỗi trang sản phẩm ghi thành phần và cách dùng. Nếu da bạn dễ phản ứng với hương liệu, hãy đọc mục thành phần trước và thử một ít trên tay. Mua lần đầu thì chọn một món, dùng hợp rồi hãy mua thêm.',
    guideTopic: 'toc-da-dau',
  },
  'ca-phe-do-uong': {
    intro:
      'Cà phê vị muối, trứng, sầu riêng và sữa dừa của C&Sea, Ahano, Durica, Kafedua, cà phê Hector, socola Choco-Oke, trà gạo lứt BH.Nong và mật hoa dừa tươi Sokfarm. Bạn chọn theo khẩu vị trước: thích béo thì xem vị trứng, sữa dừa, thích lạ thì thử vị muối hay sầu riêng, không uống cà phê thì có socola và trà gạo lứt. Cách pha ghi ở trang từng sản phẩm. Nếu bạn khó ngủ vì cà phê, hãy uống vào buổi sáng. Người đang giảm đường hoặc tránh sữa nên đọc kỹ mục thành phần. Mua làm quà thì xem trước số gói trong hộp và hạn dùng trên bao bì.',
    guideTopic: 'an-uong-lanh-manh',
  },
  'nong-san-thuc-pham': {
    intro:
      'Granola, sữa hạt gạo lứt, bánh mầm, thanh gạo lứt và xoài sấy của BH.Nong, cùng đường, mật, nước tương và giấm hoa dừa của Sokfarm. Nhóm đầu hợp với bữa sáng và bữa phụ, nhóm sau để nêm nấu hằng ngày. Mỗi trang sản phẩm ghi thành phần, khối lượng và cách bảo quản. Nhà có người dị ứng với hạt hoặc đậu nành thì đọc mục thành phần trước khi mua. Đường và mật hoa dừa có mùi vị riêng nhưng vẫn là đường, nên dùng vừa phải như các loại đường khác. Đồ khô mở gói rồi thì đậy kín, để nơi khô mát và ăn sớm.',
    guideTopic: 'an-uong-lanh-manh',
  },
};

export const categoryAboutTitle = (name: string): string => `Chọn đồ trong nhóm ${name}`;
