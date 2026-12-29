import {
  DEFAULT_LEGAL_DELIVERY,
  LEGAL_DEFAULT_SHIPPING_FLAT_FEE as DEFAULT_SHIPPING_FLAT_FEE,
  LEGAL_REFUND_WORKING_DAYS as REFUND_WORKING_DAYS,
  LEGAL_COMPLAINT_WORKING_DAYS as COMPLAINT_WORKING_DAYS,
  LEGAL_COD_MAX_PER_PARCEL as COD_MAX_PER_PARCEL,
  legalCompanyName as companyName,
  legalDeliveryTimes as deliveryTimes,
  legalInspectionDeadline as inspectionDeadlineText,
  legalOperatorBlock as operator,
  legalVnd as formatVnd,
  type LegalSlug,
  type LegalSupport,
  type LegalVars,
} from './legal-core';

/**
 * Bản nháp đầy đủ của năm chính sách (web /chinh-sach/<loại> dùng khi admin chưa nhập nội dung đã duyệt). Mini App không import tệp này:
 * nó dùng `legal-core` (định danh, số liệu, bản tóm tắt) để gói Zalo không mang ~22 KB chữ mà PROD đã có bản duyệt qua GET /config/legal/:loai.
 * Mọi thứ của legal-core được xuất lại ở đây nên `@tubutree/app-core/legal` vẫn đủ như trước cho web.
 */
export * from './legal-core';

function dieuKhoan(vars: LegalVars, support: LegalSupport): string {
  return `## 1. Giới thiệu

Tubu Tree là nền tảng bán mỹ phẩm và đồ tiêu dùng thiên nhiên, do ${companyName(vars)} ("Tubu Tree", "chúng tôi") vận hành. Khi truy cập website, mini app Zalo hoặc đặt hàng, bạn đồng ý với các điều khoản dưới đây. Nếu không đồng ý, vui lòng ngừng sử dụng dịch vụ.

${operator(support, vars)}

## 2. Tài khoản

- Bạn đăng nhập bằng tài khoản Zalo. Thông tin bạn cung cấp phải đúng và là của chính bạn.
- Bạn tự giữ an toàn cho tài khoản của mình. Hãy báo ngay cho chúng tôi nếu nghi ngờ bị người khác sử dụng.
- Chúng tôi có thể tạm khoá tài khoản có dấu hiệu gian lận hoặc vi phạm điều khoản này.

## 3. Đặt hàng và thanh toán

- Đơn hàng được xác nhận khi bạn nhận được thông báo xác nhận từ Tubu Tree. Chúng tôi có thể từ chối hoặc huỷ đơn khi hết hàng, sai giá rõ ràng hoặc có dấu hiệu gian lận, và hoàn lại số tiền bạn đã trả.
- Giá hiển thị là giá bán lẻ bằng đồng Việt Nam. Phí vận chuyển hiện riêng, và tổng số tiền bạn phải trả hiện ở bước thanh toán, trước khi bạn bấm đặt hàng.
- Các cách thanh toán: thanh toán khi nhận hàng (COD), chuyển khoản ngân hàng (quét mã QR) và Ví Tubu. Cách khả dụng có thể khác nhau theo từng đơn và được hiển thị ở bước thanh toán.
- Với chuyển khoản, vui lòng ghi đúng nội dung chuyển khoản được hiển thị để đơn được ghi nhận nhanh.
- Chi tiết hình thức thanh toán, hoàn tiền và bảo mật giao dịch xem tại [Chính sách và hình thức thanh toán](/chinh-sach/thanh-toan).

## 4. Khuyến mãi, mã giảm giá và điểm thưởng

Mã giảm giá, Điểm Xanh và các ưu đãi khác áp dụng theo điều kiện hiển thị kèm theo từng chương trình (thời hạn, đơn tối thiểu, số lần dùng). Ưu đãi không có giá trị quy đổi thành tiền mặt trừ khi chương trình ghi rõ.

## 5. Giao hàng, đổi trả

Việc giao hàng và đổi trả thực hiện theo [Chính sách vận chuyển](/chinh-sach/van-chuyen) và [Chính sách đổi trả](/chinh-sach/doi-tra).

## 6. Bảo vệ thông tin cá nhân

Chúng tôi xử lý thông tin cá nhân của bạn theo [Chính sách bảo mật](/chinh-sach/bao-mat).

## 7. Nội dung và sở hữu trí tuệ

Hình ảnh, nội dung mô tả, nhãn hiệu và giao diện trên Tubu Tree thuộc về Tubu Tree hoặc các thương hiệu đối tác. Bạn không được sao chép, sử dụng cho mục đích thương mại khi chưa có sự đồng ý bằng văn bản.

## 8. Hành vi không được phép

- Cung cấp thông tin sai sự thật, mạo danh người khác.
- Can thiệp vào hệ thống, khai thác lỗi để trục lợi (ví dụ lạm dụng mã giảm giá, điểm thưởng).
- Đăng nội dung vi phạm pháp luật hoặc xúc phạm người khác trong phần đánh giá, cộng đồng.

## 9. Giới hạn trách nhiệm

Chúng tôi cố gắng để dịch vụ hoạt động ổn định nhưng không bảo đảm không gián đoạn. Trong phạm vi pháp luật cho phép, chúng tôi không chịu trách nhiệm về thiệt hại gián tiếp phát sinh từ việc gián đoạn dịch vụ ngoài tầm kiểm soát hợp lý. Điều này không ảnh hưởng đến quyền lợi của người tiêu dùng theo quy định pháp luật.

## 10. Thay đổi điều khoản

Chúng tôi có thể cập nhật điều khoản và sẽ đăng bản mới tại trang này. Việc bạn tiếp tục sử dụng dịch vụ sau khi bản mới có hiệu lực được hiểu là bạn đồng ý với thay đổi.

## 11. Khiếu nại

Khiếu nại gửi qua hotline hoặc email ở mục Liên hệ bên dưới, kèm mã đơn và mô tả vấn đề. Khiếu nại được tiếp nhận và phản hồi, thời gian xử lý dự kiến được báo ngay khi tiếp nhận. Nếu hai bên không tự thoả thuận được, có thể nhờ tổ chức bảo vệ người tiêu dùng hoặc cơ quan quản lý nhà nước hỗ trợ.

## 12. Luật áp dụng và giải quyết tranh chấp

Điều khoản này tuân theo pháp luật Việt Nam, gồm Luật Thương mại điện tử 2025 (số 122/2025/QH15) và Nghị định 248/2026/NĐ-CP. Khi có tranh chấp, hai bên ưu tiên thương lượng; nếu không đạt được thoả thuận, tranh chấp được giải quyết tại Toà án có thẩm quyền theo quy định pháp luật.

## 13. Liên hệ

Mọi thắc mắc về điều khoản này, vui lòng liên hệ hotline ${support.hotline} hoặc email ${support.email}.`;
}

function baoMat(vars: LegalVars, support: LegalSupport): string {
  return `## 1. Phạm vi

Chính sách này giải thích cách ${companyName(vars)} ("Tubu Tree") thu thập, sử dụng, chia sẻ và bảo vệ thông tin cá nhân của bạn khi dùng website và mini app Zalo của Tubu Tree. Chính sách được xây dựng theo quy định về bảo vệ thông tin cá nhân trong thương mại điện tử tại Luật Thương mại điện tử 2025 (số 122/2025/QH15), Nghị định 248/2026/NĐ-CP và các văn bản sửa đổi, bổ sung, thay thế, cùng pháp luật về bảo vệ dữ liệu cá nhân.

${operator(support, vars)}

## 2. Thông tin chúng tôi thu thập

- Thông tin tài khoản: tên hiển thị, mã định danh Zalo, số điện thoại, email (nếu bạn cung cấp).
- Thông tin giao hàng: họ tên người nhận, số điện thoại, địa chỉ nhận hàng.
- Thông tin đơn hàng và thanh toán: sản phẩm đã mua, giá trị đơn, phương thức thanh toán, trạng thái thanh toán. Chúng tôi không lưu số thẻ ngân hàng của bạn.
- Thông tin sử dụng: thiết bị, trình duyệt, các trang bạn xem và nguồn truy cập (ví dụ liên kết giới thiệu) để cải thiện dịch vụ và đối soát ưu đãi.

## 3. Mục đích sử dụng

- Xử lý đơn hàng, giao hàng, thanh toán, đổi trả và chăm sóc khách hàng.
- Vận hành tài khoản, điểm thưởng, mã giảm giá và chương trình giới thiệu.
- Gửi thông báo liên quan đến đơn hàng. Thông tin khuyến mãi chỉ gửi khi bạn đồng ý nhận.
- Phòng ngừa gian lận, bảo đảm an toàn hệ thống và tuân thủ quy định pháp luật.

## 4. Chia sẻ thông tin

Chúng tôi chỉ chia sẻ phần thông tin cần thiết cho các bên sau, và chỉ để thực hiện dịch vụ bạn yêu cầu:

- Đơn vị vận chuyển (họ tên, số điện thoại, địa chỉ nhận hàng).
- Ngân hàng, cổng thanh toán hoặc đối tác đối soát chuyển khoản.
- Nhà cung cấp hạ tầng, lưu trữ và công cụ vận hành làm việc theo hợp đồng bảo mật với chúng tôi.
- Cơ quan nhà nước có thẩm quyền khi có yêu cầu hợp pháp.

Chúng tôi không bán thông tin cá nhân của bạn.

## 5. Thời gian lưu trữ

Thông tin được lưu trong thời gian bạn còn sử dụng dịch vụ và thêm thời gian cần thiết để đáp ứng nghĩa vụ kế toán, thuế và giải quyết khiếu nại theo quy định pháp luật.

## 6. Bảo mật

Chúng tôi áp dụng các biện pháp kỹ thuật và quản lý hợp lý như mã hoá đường truyền, phân quyền truy cập và ghi nhật ký thao tác. Không có hệ thống nào an toàn tuyệt đối; nếu phát hiện sự cố ảnh hưởng đến bạn, chúng tôi sẽ thông báo theo quy định pháp luật.

## 7. Quyền của bạn

Theo pháp luật về bảo vệ dữ liệu cá nhân (Luật Bảo vệ dữ liệu cá nhân 2025, số 91/2025/QH15), bạn có quyền được biết, đồng ý hoặc rút lại sự đồng ý, truy cập, chỉnh sửa, yêu cầu xoá dữ liệu và khiếu nại. Bạn có thể tự sửa họ tên trong mục Tài khoản. Muốn đổi số điện thoại hoặc thực hiện các quyền còn lại, vui lòng gửi yêu cầu cho chúng tôi qua thông tin liên hệ bên dưới.

## 8. Cookie và công nghệ tương tự

Website dùng bộ nhớ trình duyệt và cookie cần thiết để giữ phiên đăng nhập, giỏ hàng và ghi nhận nguồn giới thiệu. Bạn có thể xoá chúng trong cài đặt trình duyệt, nhưng một số tính năng có thể không hoạt động.

Website dùng Meta Pixel (Meta Platforms) để đo hiệu quả quảng cáo trên Facebook và Instagram. Pixel chỉ chạy và ghi nhận ở các trang công khai (trang chủ, sản phẩm, giỏ hàng, thanh toán); không ghi nhận trang đăng nhập, tài khoản, đơn hàng hay quản trị, kể cả khi bạn chuyển từ trang khác sang. Pixel ghi nhận thao tác xem sản phẩm, thêm vào giỏ, bắt đầu thanh toán, đặt hàng và giá trị đơn. Chúng tôi không gửi họ tên, số điện thoại, email hay địa chỉ của bạn cho Meta. Meta có thể đặt cookie trên trình duyệt của bạn; bạn có thể xoá hoặc chặn cookie trong cài đặt trình duyệt. Meta có thể kết hợp thông tin này với tài khoản Facebook/Instagram của bạn theo chính sách riêng của Meta; bạn có thể tắt quảng cáo dựa trên hoạt động ngoài Facebook trong phần Cài đặt › Trung tâm tài khoản › Hoạt động bên ngoài Meta.

## 9. Thay đổi chính sách

Khi cập nhật, chúng tôi sẽ đăng bản mới tại trang này. Xem thêm [Điều khoản sử dụng](/chinh-sach/dieu-khoan).

## 10. Liên hệ

Hotline ${support.hotline} hoặc email ${support.email}.`;
}

function doiTra(vars: LegalVars, support: LegalSupport): string {
  const days = vars.returnWindowDays;
  const window =
    days > 0
      ? `Bạn có thể yêu cầu đổi hoặc trả hàng trong vòng ${days} ngày kể từ khi đơn được giao thành công. Yêu cầu gửi ngay trong mục Đơn hàng của tài khoản.`
      : 'Hiện Tubu Tree chưa nhận yêu cầu đổi trả sau khi giao hàng thành công. Nếu sản phẩm có vấn đề khi nhận, vui lòng liên hệ ngay với chúng tôi qua thông tin ở cuối trang.';
  const inspectionDeadline = inspectionDeadlineText(days);
  return `## 1. Thời hạn đổi trả

${window}

## 2. Trường hợp được chấp nhận

- Sản phẩm bị lỗi, hư hỏng, đổ vỡ hoặc hết hạn khi nhận hàng.
- Giao sai sản phẩm, sai phân loại hoặc thiếu hàng so với đơn.
- Sản phẩm không đúng mô tả đã đăng trên Tubu Tree.

## 3. Trường hợp không áp dụng

- Quá thời hạn nêu trên.
- Sản phẩm đã mở nắp hoặc đã sử dụng mà không phải do lỗi sản xuất hoặc vận chuyển, đặc biệt với mỹ phẩm và sản phẩm dùng trực tiếp lên da (vì lý do vệ sinh, an toàn).
- Sản phẩm bị hư hỏng do bảo quản hoặc sử dụng sai cách.
- Quà tặng kèm hoặc sản phẩm thuộc chương trình ghi rõ không đổi trả.

## 4. Cách yêu cầu đổi trả

1. Vào Tài khoản, chọn đơn hàng đã giao và bấm yêu cầu đổi trả.
2. Chụp ảnh sản phẩm, bao bì và tem nhãn; mô tả ngắn gọn lỗi gặp phải.
3. Tubu Tree xem xét và phản hồi. Nếu cần thêm thông tin, chúng tôi sẽ liên hệ qua số điện thoại của bạn.
4. Khi được chấp nhận, vui lòng giữ nguyên sản phẩm và bao bì để đơn vị vận chuyển đến lấy hoặc gửi lại theo hướng dẫn.

## 5. Hoàn tiền

- Tubu Tree hoàn tiền vào Ví Tubu hoặc tài khoản ngân hàng bạn chọn sau khi duyệt yêu cầu; đơn đã trả bằng Ví Tubu hoàn về Ví Tubu.
- Thời gian hoàn tiền: ${REFUND_WORKING_DAYS} ngày làm việc kể từ khi Tubu Tree nhận lại và kiểm tra sản phẩm nếu về tài khoản ngân hàng; về Ví Tubu thì ngay khi yêu cầu được duyệt.
- Điểm thưởng hoặc mã giảm giá đã dùng cho đơn được xử lý theo điều kiện của từng chương trình.

## 6. Chi phí vận chuyển đổi trả

Nếu lỗi thuộc về Tubu Tree hoặc đơn vị vận chuyển, Tubu Tree chịu phí vận chuyển đổi trả. Trường hợp khác, chi phí được thông báo trước khi bạn xác nhận.

Xem thêm [Chính sách vận chuyển](/chinh-sach/van-chuyen) và [Chính sách và hình thức thanh toán](/chinh-sach/thanh-toan).

## 7. Chính sách kiểm hàng khi nhận hàng

- Đồng kiểm: khi nhận hàng, bạn được cùng nhân viên giao hàng (bưu tá) kiểm tra ngoại quan kiện hàng và số lượng sản phẩm trước khi ký nhận hoặc thanh toán (với đơn COD). Đồng kiểm chưa bao gồm mở nắp hay dùng thử sản phẩm.
- Quay video: bạn nên quay video liên tục từ lúc mở kiện đến khi kiểm xong, thấy rõ nhãn vận đơn. Video giúp Tubu Tree xử lý nhanh với đơn vị vận chuyển khi hàng móp méo, thiếu hoặc sai.
- ${inspectionDeadline}
- Hoàn tiền: khi yêu cầu được chấp nhận, Tubu Tree hoàn tiền theo mục 5 ở trên.

## 8. Liên hệ

${operator(support, vars)}`;
}

function vanChuyen(vars: LegalVars, support: LegalSupport): string {
  const freeship =
    vars.freeshipThreshold > 0
      ? `Phần hàng do Tubu Tree giao từ ${formatVnd(vars.freeshipThreshold)} được miễn phí vận chuyển. Một số hạng thành viên hoặc chương trình có thể có ngưỡng miễn phí khác, được hiển thị ở giỏ hàng.`
      : 'Mọi phần hàng do Tubu Tree giao đều được miễn phí vận chuyển.';
  const fee = vars.shippingFlatFee ?? DEFAULT_SHIPPING_FLAT_FEE;
  const flatFee =
    vars.freeshipThreshold <= 0
      ? ''
      : fee > 0
        ? `- Phần hàng Tubu Tree giao chưa đạt mức miễn phí (tính trên tiền hàng của riêng phần đó) chịu phí vận chuyển cố định ${formatVnd(fee)}, không phụ thuộc địa chỉ hay khối lượng.`
        : '- Phần hàng Tubu Tree giao chưa đạt mức miễn phí cũng không mất phí vận chuyển.';
  const inspectionDeadline = inspectionDeadlineText(vars.returnWindowDays);
  return `## 1. Phạm vi giao hàng

Tubu Tree giao hàng tới các khu vực mà đơn vị vận chuyển phục vụ. Nếu địa chỉ của bạn nằm ngoài vùng giao, hệ thống sẽ báo ở bước thanh toán.

## 2. Phí vận chuyển

- ${freeship}
${flatFee}
- Hàng giao từ kho nhà cung cấp: kho nhà cung cấp đóng gói và bàn giao cho đơn vị vận chuyển thay Tubu Tree. Phí của kiện này theo mức của từng kho (mặc định hiện là 30.000đ), hiện ở bước thanh toán trước khi bạn đặt. Một số kho miễn phí khi giá trị hàng đạt mức.

## 3. Thời gian giao hàng dự kiến

${deliveryTimes(vars.delivery ?? DEFAULT_LEGAL_DELIVERY)}
- Thời gian tính từ lúc đơn được xác nhận (với chuyển khoản là từ lúc Tubu Tree nhận được tiền) và không tính ngày lễ, ngày nghỉ. Đơn gặp thiên tai, dịch bệnh hoặc sự cố vận chuyển có thể lâu hơn dự kiến.

## 4. Nhận hàng và kiểm tra

- Vui lòng giữ điện thoại để nhân viên giao hàng liên hệ. Giao không thành công quá số lần quy định, đơn có thể bị hoàn về kho.

### Chính sách kiểm hàng khi nhận hàng

- Đồng kiểm: khi nhận hàng, bạn được cùng nhân viên giao hàng (bưu tá) kiểm tra ngoại quan kiện hàng và số lượng sản phẩm trước khi ký nhận hoặc thanh toán (với đơn COD). Đồng kiểm chưa bao gồm mở nắp hay dùng thử sản phẩm.
- Quay video: bạn nên quay video liên tục từ lúc mở kiện đến khi kiểm xong, thấy rõ nhãn vận đơn. Nếu thấy móp méo, rách, ướt, thiếu hoặc sai sản phẩm, hãy chụp ảnh và liên hệ ngay với Tubu Tree.
- ${inspectionDeadline}
- Hoàn tiền: tiền hoàn về Ví Tubu ngay khi yêu cầu được duyệt, hoặc về tài khoản ngân hàng bạn chọn trong ${REFUND_WORKING_DAYS} ngày làm việc kể từ khi Tubu Tree nhận lại và kiểm tra sản phẩm; đơn đã trả bằng Ví Tubu hoàn về Ví Tubu, xem [Chính sách đổi trả](/chinh-sach/doi-tra).

## 5. Thanh toán khi nhận hàng (COD)

Với đơn COD, bạn thanh toán cho nhân viên giao hàng khi nhận. Một số đơn có thể không áp dụng COD (ví dụ đơn giá trị cao), hệ thống sẽ báo ở bước thanh toán. Các hình thức thanh toán khác xem tại [Chính sách và hình thức thanh toán](/chinh-sach/thanh-toan).

## 6. Theo dõi đơn hàng

Bạn xem trạng thái và mã vận đơn trong mục Đơn hàng của tài khoản.

## 7. Đổi trả

Điều kiện đổi trả xem tại [Chính sách đổi trả](/chinh-sach/doi-tra).

## 8. Liên hệ

${operator(support, vars)}`;
}

function thanhToan(vars: LegalVars, support: LegalSupport): string {
  return `## 1. Phạm vi

Chính sách này nêu các hình thức thanh toán, cách hoàn tiền và cách ${companyName(vars)} ("Tubu Tree") bảo vệ giao dịch của bạn khi mua trên website và mini app Zalo của Tubu Tree.

${operator(support, vars)}

## 2. Các hình thức thanh toán

- Thanh toán khi nhận hàng (COD): bạn trả tiền cho nhân viên giao hàng khi nhận. Một số đơn có thể không áp dụng COD (ví dụ đơn giá trị cao), hệ thống sẽ báo ở bước thanh toán.
- Chuyển khoản ngân hàng (quét mã VietQR): bạn chuyển đúng số tiền và đúng nội dung chuyển khoản được hiển thị ở bước thanh toán. Đơn được ghi nhận khi Tubu Tree đối soát thấy tiền về tài khoản.
- Ví Tubu: dùng số dư trong ví để thanh toán đơn hàng.
- Điểm Xanh: bạn có thể dùng để trừ vào tiền hàng theo điều kiện hiển thị ở bước thanh toán.

Cách thanh toán khả dụng có thể khác nhau theo từng đơn. Số tiền cần trả, gồm cả phí vận chuyển, luôn được hiển thị trước khi bạn bấm đặt hàng.

## 3. Thời điểm thu tiền

- Với đơn COD, Tubu Tree không thu tiền trước khi giao hàng.
- Chỉ khi bạn chủ động chọn chuyển khoản hoặc Ví Tubu thì khoản tiền mới được thu trước khi giao hàng. Mọi khoản thu này đều được đối soát và ghi nhận minh bạch: bạn xem được trạng thái thanh toán của đơn trong mục Đơn hàng và lịch sử giao dịch trong Ví Tubu.
- Tubu Tree không yêu cầu bạn chuyển tiền ngoài các hình thức nêu trên. Hãy báo ngay cho Tubu Tree nếu có người nhân danh Tubu Tree đề nghị bạn chuyển tiền theo cách khác.

## 4. Hoàn tiền

- Trường hợp được hoàn: đơn bị huỷ sau khi bạn đã thanh toán trước, đơn bị từ chối do hết hàng hoặc sai giá, hoặc yêu cầu đổi trả đã được duyệt theo [Chính sách đổi trả](/chinh-sach/doi-tra).
- Hoàn về đâu: vào Ví Tubu hoặc tài khoản ngân hàng bạn chọn; đơn đã trả bằng Ví Tubu hoàn về Ví Tubu. Đơn COD chưa giao chưa phát sinh khoản thu nên không có tiền cần hoàn.
- Thời gian: về Ví Tubu ngay khi yêu cầu được duyệt; về tài khoản ngân hàng trong ${REFUND_WORKING_DAYS} ngày làm việc kể từ khi Tubu Tree duyệt yêu cầu (với đổi trả là kể từ khi nhận lại và kiểm tra sản phẩm). Thời gian ghi có còn phụ thuộc ngân hàng.
- Điểm Xanh hoặc mã giảm giá đã dùng cho đơn được xử lý theo điều kiện của từng chương trình.

## 5. Bảo mật giao dịch

- Tubu Tree không lưu số thẻ ngân hàng của bạn.
- Giao dịch qua cổng hoặc ví điện tử được xác thực tại chính cổng thanh toán đó. Tubu Tree chỉ nhận kết quả thanh toán (thành công hoặc thất bại), không nhận mật khẩu hay mã OTP của bạn.
- Đường truyền được mã hoá. Cách Tubu Tree xử lý thông tin cá nhân xem tại [Chính sách bảo mật](/chinh-sach/bao-mat).

## 6. Khiếu nại về thanh toán

Nếu bạn bị trừ tiền mà đơn chưa được ghi nhận, bị trừ sai số tiền hoặc chưa nhận được tiền hoàn, hãy liên hệ hotline ${support.hotline} hoặc email ${support.email}, kèm mã đơn và ảnh chụp giao dịch. Tubu Tree tiếp nhận, kiểm tra và phản hồi bạn. Tranh chấp chưa thương lượng được giải quyết theo [Điều khoản sử dụng](/chinh-sach/dieu-khoan).`;
}

function gia(vars: LegalVars, support: LegalSupport): string {
  const fee = vars.shippingFlatFee ?? DEFAULT_SHIPPING_FLAT_FEE;
  const shipping =
    vars.freeshipThreshold <= 0
      ? '- Phần hàng do Tubu Tree giao được miễn phí vận chuyển.'
      : fee > 0
        ? `- Phần hàng do Tubu Tree giao: phí vận chuyển cố định ${formatVnd(fee)} khi tiền hàng của phần đó dưới ${formatVnd(vars.freeshipThreshold)}; từ ${formatVnd(vars.freeshipThreshold)} được miễn phí.`
        : `- Phần hàng do Tubu Tree giao: miễn phí vận chuyển từ ${formatVnd(vars.freeshipThreshold)}; dưới mức này cũng không mất phí.`;
  return `## 1. Phạm vi

Chính sách này nêu cách ${companyName(vars)} ("Tubu Tree") niêm yết giá và tính tiền khi bạn mua trên website và mini app Zalo của Tubu Tree.

${operator(support, vars)}

## 2. Giá niêm yết

- Giá bằng đồng Việt Nam (VNĐ), hiện ở trang sản phẩm theo từng phân loại.
- Giá niêm yết đã bao gồm thuế giá trị gia tăng (nếu có).
- Hoá đơn điện tử được xuất theo yêu cầu của bạn.

## 3. Phí vận chuyển

Phí vận chuyển tính riêng cho từng kiện hàng và hiện trước khi bạn đặt hàng.

${shipping}
- Phần hàng giao thẳng từ kho nhà cung cấp: phí theo mức của kho đó, hiện ở bước thanh toán trước khi bạn đặt.

Xem thêm [Chính sách vận chuyển](/chinh-sach/van-chuyen).

## 4. Khuyến mãi

- Giá khuyến mãi, giá Giờ vàng và combo luôn ghi rõ thời gian áp dụng ngay trên trang.
- Mã giảm giá và Điểm Xanh được trừ ở bước thanh toán, theo điều kiện của từng chương trình.

## 5. Giá chốt khi đặt hàng

- Giá bạn thấy lúc đặt là giá của đơn đó. Nếu giá đổi sau khi bạn đã đặt, đơn đã đặt không bị ảnh hưởng.
- Tổng số tiền bạn phải trả hiện ở bước thanh toán, trước khi bạn bấm đặt hàng.

## 6. Khi giá hiển thị sai

Nếu giá sai rõ ràng (ví dụ lỗi nhập làm giá thấp bất thường), Tubu Tree sẽ báo cho bạn và huỷ đơn đó. Bạn được hoàn lại đủ số tiền đã trả, xem [Chính sách và hình thức thanh toán](/chinh-sach/thanh-toan).

## 7. Liên hệ

Hotline ${support.hotline} hoặc email ${support.email}.`;
}

function khieuNai(vars: LegalVars, support: LegalSupport): string {
  const returnReply =
    vars.returnWindowDays > 0
      ? 'Yêu cầu đổi trả được phản hồi trong 24 giờ.'
      : 'Phản ánh về hàng lỗi, thiếu hoặc sai khi nhận được phản hồi trong 24 giờ.';
  return `## 1. Phạm vi

Trang này nêu cách bạn gửi phản ánh, khiếu nại tới ${companyName(vars)} ("Tubu Tree") và cách Tubu Tree giải quyết.

${operator(support, vars)}

## 2. Cách gửi phản ánh, khiếu nại

- Gọi hotline ${support.hotline}.
- Gửi email tới ${support.email}.
- Nhắn Zalo Tubu Tree, hoặc bấm liên hệ hỗ trợ trong chi tiết đơn hàng.

Bạn nên gửi kèm:

- Mã đơn hàng.
- Mô tả ngắn vấn đề bạn gặp.
- Ảnh hoặc video (nếu có).

## 3. Các bước xử lý

1. Tiếp nhận: Tubu Tree nhận phản ánh của bạn qua một trong các kênh trên.
2. Xác nhận: trong 1 ngày làm việc, Tubu Tree báo bạn đã nhận được.
3. Xác minh: Tubu Tree kiểm tra đơn hàng. Có thể nhờ bạn gửi thêm ảnh, video hoặc gửi lại hàng.
4. Trả lời: Tubu Tree báo kết quả và cách xử lý, ví dụ đổi hàng, nhận lại hàng hoặc hoàn tiền.

## 4. Thời hạn giải quyết

- ${returnReply}
- Khiếu nại khác được giải quyết trong tối đa ${COMPLAINT_WORKING_DAYS} ngày làm việc kể từ khi Tubu Tree nhận đủ thông tin.
- Với hàng giao thẳng từ kho nhà cung cấp, Tubu Tree vẫn là đầu mối tiếp nhận và chịu trách nhiệm giải quyết.

Điều kiện và cách hoàn tiền xem tại [Chính sách đổi trả](/chinh-sach/doi-tra) và [Chính sách và hình thức thanh toán](/chinh-sach/thanh-toan).

## 5. Khi bạn chưa đồng ý với kết quả

- Bạn có thể gửi lại cho Tubu Tree để được xem xét thêm.
- Bạn có thể nhờ tổ chức bảo vệ quyền lợi người tiêu dùng hoặc cơ quan quản lý nhà nước hỗ trợ.
- Nếu vẫn chưa thống nhất, bạn có thể đưa việc ra toà án có thẩm quyền.

## 6. Bảo mật thông tin khiếu nại

Thông tin trong khiếu nại chỉ dùng để xử lý khiếu nại và không chia sẻ cho người không liên quan. Xem [Chính sách bảo mật](/chinh-sach/bao-mat).`;
}

function dieuKienCungCap(vars: LegalVars, support: LegalSupport): string {
  return `## 1. Phạm vi

Trang này nêu điều kiện và hạn chế khi ${companyName(vars)} ("Tubu Tree") cung cấp hàng hoá trên website và mini app Zalo của Tubu Tree.

${operator(support, vars)}

## 2. Khu vực giao hàng

- Tubu Tree giao hàng trong lãnh thổ Việt Nam, tới các khu vực đơn vị vận chuyển phục vụ. Địa chỉ ngoài vùng giao được báo ở bước thanh toán.
- Một số nhóm hàng, như thực phẩm tươi và hoa, chỉ giao ở những khu vực ghi trên trang sản phẩm.

Xem thêm [Chính sách vận chuyển](/chinh-sach/van-chuyen).

## 3. Số lượng có hạn

- Hàng khuyến mãi, giá Giờ vàng và quà tặng có thể giới hạn số lượng, hoặc số lượng mỗi khách. Hết số lượng thì chương trình dừng.
- Số lượng mua mỗi đơn có thể bị giới hạn theo từng sản phẩm. Giới hạn (nếu có) hiện ở trang sản phẩm và giỏ hàng.

## 4. Hình thức thanh toán áp dụng

- Thanh toán khi nhận hàng (COD) áp dụng tối đa ${formatVnd(COD_MAX_PER_PARCEL)} cho mỗi kiện hàng.
- Hàng giao thẳng từ kho nhà cung cấp chỉ thanh toán khi nhận hàng (COD) hoặc bằng Ví Tubu.

Xem thêm [Chính sách và hình thức thanh toán](/chinh-sach/thanh-toan).

## 5. Khi Tubu Tree từ chối hoặc huỷ đơn

Tubu Tree có thể từ chối hoặc huỷ đơn khi:

- Hết hàng.
- Giá hiển thị sai rõ ràng.
- Không liên lạc được qua thông tin giao hàng bạn cung cấp.
- Có dấu hiệu gian lận.

Tubu Tree sẽ báo cho bạn và hoàn lại số tiền đã trả.

## 6. Hàng không bán

Tubu Tree không bán hàng hoá pháp luật cấm kinh doanh.

## 7. Thông tin sản phẩm

Thành phần, hạn dùng và xuất xứ được ghi trên trang sản phẩm. Hãy đọc kỹ trước khi đặt hàng.

## 8. Liên hệ

Hotline ${support.hotline} hoặc email ${support.email}.`;
}

/** Bản nháp dùng khi admin chưa nhập nội dung đã duyệt (SystemConfig legal.<loai>). */
export function defaultLegalContent(slug: LegalSlug, vars: LegalVars, support: LegalSupport): string {
  switch (slug) {
    case 'dieu-khoan':
      return dieuKhoan(vars, support);
    case 'bao-mat':
      return baoMat(vars, support);
    case 'doi-tra':
      return doiTra(vars, support);
    case 'van-chuyen':
      return vanChuyen(vars, support);
    case 'thanh-toan':
      return thanhToan(vars, support);
    case 'gia':
      return gia(vars, support);
    case 'khieu-nai':
      return khieuNai(vars, support);
    case 'dieu-kien-cung-cap':
      return dieuKienCungCap(vars, support);
  }
}
