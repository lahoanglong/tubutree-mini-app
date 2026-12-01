# Kiểm dữ kiện 10 bài nháp Cẩm nang (01/12/2026)

Mục đích: mỗi con số, mốc thời gian, lời khuyên có gắn tên tổ chức hay luật trong 10 bài đều được đối chiếu với nguồn gốc. Câu sai hoặc không có nguồn thì đã sửa hay bỏ ngay trong bài. Nguồn trang chủ đã đổi sang link trang cụ thể.

Cách đọc bảng:
- **đúng**: nguồn nói đúng như bài, giữ nguyên (có khi chỉ sửa chữ cho rõ).
- **sửa**: bài nói lệch, thiếu hoặc cũ; đã sửa câu theo nguồn.
- **bỏ**: không tìm thấy nguồn, đã bỏ ý đó.
- **thêm**: thêm một ý ngắn từ chính nguồn đã dẫn, để câu cũ đủ nghĩa.

Bộ lọc chữ (`articleClaimReport`, đọc tiêu đề, mô tả, thân bài, FAQ, nhãn nguồn, tên "Biên tập Tubu Tree"; không đọc dòng lưu ý cuối) chạy lại sau khi sửa: **cả 10 bài 0 câu chặn**. `warnWords` trong từng tệp đã ghi đúng danh sách cảnh báo bộ lọc trả về.

## Tóm tắt

| Bài | Ý đã kiểm | Sửa | Bỏ | Thêm | Chặn | Cảnh báo |
|---|---|---|---|---|---|---|
| 01 Bảo quản rau củ | 10 | 6 | 1 | 1 | 0 | 2: fda, usda |
| 02 Vệ sinh bình sữa | 11 | 6 | 0 | 1 | 0 | 2: vi khuẩn, bác sĩ |
| 03 Rửa tay | 11 | 2 | 0 | 0 | 0 | 2: viện, bác sĩ |
| 04 Dọn nhà có trẻ nhỏ | 7 | 2 | 1 | 1 | 0 | 1: bác sĩ |
| 05 Chăm tóc hanh khô | 12 | 6 | 2 | 0 | 0 | 2: viện, bác sĩ |
| 06 Đường hoa dừa | 8 | 1 | 1 | 1 | 0 | 3: 10%, 5%, bác sĩ |
| 07 Bữa sáng granola | 7 | 4 | 0 | 0 | 0 | 2: bác sĩ, dị ứng |
| 08 Môi khô mùa lạnh | 11 | 3 | 3 | 1 | 0 | 2: viện, bác sĩ |
| 09 Quà Tết bố mẹ | 5 | 1 | 0 | 0 | 0 | 4: an toàn, xuất xứ, bác sĩ, viện |
| 10 Refill giảm rác nhựa | 9 | 2 | 1 | 2 | 0 | 0 |

Độ dài thân bài sau khi sửa: 930–1.022 chữ (trước 902–946), mỗi bài lệch không quá 9% so với bản cũ. Dòng `{{product:…}}` giữ nguyên.

Chữ "viện" ở bài 3, 5, 8, 9 đến từ tên "Học viện Da liễu Hoa Kỳ" hoặc "Viện" trong nhãn nguồn. "xuất xứ" ở bài 9 là chữ của quy định nhãn hàng hoá. Người duyệt chỉ cần tích "đã xem".

## Bài 01. Bảo quản rau củ trong tủ lạnh

| Ý trong bài | Kết quả | Nguồn |
|---|---|---|
| WHO: tách đồ sống và đồ chín, cất trong hộp | đúng | https://www.who.int/publications/i/item/five-keys-to-safer-food---poster |
| WHO: giữ đồ cần làm lạnh dưới 5 °C | sửa: WHO nói cất đồ chín và đồ dễ hỏng vào tủ lạnh sớm, nên ở dưới 5 °C | như trên |
| FDA: tủ lạnh 4 °C hoặc thấp hơn; nhiệt kế tủ lạnh rẻ, dễ dùng | đúng | https://www.fda.gov/consumers/consumer-updates/are-you-storing-food-safely |
| Lau tủ lạnh định kỳ | thêm: FDA khuyên lau thường xuyên và lau ngay khi rơi vãi | như trên |
| FAQ: rau củ có đốm mốc thì bỏ cả | sửa: rau lá, rau quả mềm thì bỏ; củ cứng (cà rốt, bắp cải) cắt bỏ phần mốc, lấn ra ít nhất khoảng 2,5 cm (1 inch) | https://www.fsis.usda.gov/food-safety/safe-food-handling-and-preparation/food-safety-basics/molds-food-are-they-dangerous |
| Phần "Khi nào nên bỏ rau" và mẹo 8 | sửa cho khớp FAQ mới | như trên |
| WHO: người lớn ăn ít nhất khoảng 400 g rau, trái cây | sửa: bản tin WHO 26/01/2026 ghi "người từ 10 tuổi trở lên, ít nhất 400 g" | https://www.who.int/news-room/fact-sheets/detail/healthy-diet |
| "tương đương khoảng năm phần nhỏ" | bỏ: bản tin hiện tại không còn ghi | như trên |
| Rửa rau trước khi nấu | sửa: WHO nhắc rửa rau quả, nhất là món ăn sống; thêm "rửa kỹ dưới vòi nước sạch" | WHO Five keys (như trên); FDA: https://www.fda.gov/consumers/consumer-updates/7-tips-cleaning-fruits-vegetables |
| Cách dùng nước lau đa năng | sửa theo mô tả sản phẩm đã duyệt: xịt lên bề mặt, chờ vài giây, lau bằng khăn ẩm | `docs/2026-11-30-san-pham-12-12/03-mo-ta-moi.md` mục 6 |

Ghi chú: ý "trái cây chín thải khí làm rau xanh nhanh vàng" và "hành, tỏi, khoai để nơi khô thoáng" là kiến thức chung, bài không gắn tên tổ chức, giữ nguyên.

## Bài 02. Vệ sinh bình sữa cho bé

| Ý trong bài | Kết quả | Nguồn |
|---|---|---|
| Hướng dẫn của WHO nhấn mạnh rửa kỹ dụng cụ pha sữa | đúng | https://www.who.int/publications/i/item/9789241595414 |
| Rửa tay bằng xà phòng trước khi chạm vào bình | đúng (CDC: rửa tay 20 giây trước khi rửa đồ cho bé bú) | https://www.cdc.gov/hygiene/about/clean-sanitize-store-infant-feeding-items.html |
| Chổi rửa để riêng cho đồ của bé | sửa: thêm chậu riêng, không rửa thẳng trong bồn rửa chén | như trên |
| Đun sôi "vài phút" | sửa: CDC hướng dẫn ngập nước, đun sôi 5 phút, gắp bằng kẹp sạch | như trên |
| Úp khô trên giá phơi | sửa: để tự khô trên khăn sạch hoặc giá sạch, không lau bằng khăn | như trên |
| FAQ: bao lâu đun sôi một lần | sửa: CDC khuyên ít nhất mỗi ngày một lần nếu bé dưới 2 tháng, sinh non hoặc sức đề kháng yếu | như trên |
| WHO: sữa pha chưa dùng trong khoảng 2 giờ thì bỏ | đúng, viết lại cho rõ: bỏ phần không dùng hết trong 2 giờ | https://www.who.int/publications/i/item/9789241595414 |
| Thời gian dùng sữa đã pha | thêm: CDC dùng trong 2 giờ sau khi pha, 1 giờ từ lúc bú; chưa bú thì cất tủ lạnh, dùng trong 24 giờ | https://www.cdc.gov/infant-toddler-nutrition/formula-feeding/preparation-and-storage.html |
| FAQ: sữa bé bú thừa | sửa: CDC khuyên đổ bỏ sữa thừa trong bình ngay sau cữ bú | như trên |
| "WHO có hướng dẫn riêng về nhiệt độ nước" | sửa: ghi rõ nước đã đun sôi, để nguội nhưng không dưới 70 °C | WHO (như trên); CDC (như trên, có ghi 70 °C) |
| Không chọc vật nhọn vào lỗ núm ti | đúng (kinh nghiệm chung, không gắn tổ chức) | — |

Nguồn trang chủ AAP và Bộ Y tế không được bài dẫn tới, đã bỏ.

## Bài 03. Rửa tay đúng cách mà da tay không khô rát

| Ý trong bài | Kết quả | Nguồn |
|---|---|---|
| WHO: cả quy trình 40–60 giây | đúng (đã đọc chữ trong tờ hướng dẫn WHO) | https://www.afro.who.int/sites/default/files/2017-06/Hand_Hygiene_Why_How_and_When_Brochure.pdf |
| CDC: chà xà phòng ít nhất 20 giây | đúng | https://www.cdc.gov/clean-hands/about/index.html |
| Danh sách thời điểm rửa tay "của WHO và CDC" | sửa: ghi là danh sách của CDC, thêm "trong khi nấu", "thức ăn thú cưng" | như trên |
| Bộ Y tế: rửa tay 6 bước, thứ tự từng bước | đúng (đối chiếu qua bài của bệnh viện, xem mục chưa kiểm được) | Quyết định 3916/QĐ-BYT ngày 28/8/2017 |
| FAQ: nước ấm hay lạnh đều được | đúng: CDC ghi nước sạch "ấm hoặc lạnh" | CDC (như trên) |
| Nước nóng làm da khô; nên dùng nước ấm | đúng | https://www.aad.org/public/everyday-care/skin-care-basics/dry/dermatologists-tips-relieve-dry-skin |
| "Da tay khô thường đến từ ba thứ…" | sửa: bỏ khẳng định nguyên nhân, nói chung là rửa nhiều, ngâm nước, nước nóng làm da khô hơn (AAD) | AAD (như trên) |
| Thoa kem ngay sau khi rửa | đúng (AAD: thoa sau mỗi lần rửa tay) | AAD (như trên) |
| Mang găng khi làm việc nhà | đúng (AAD) | AAD (như trên) |
| 15/10 là Ngày rửa tay toàn cầu | đúng; đổi tên gọi quen ở Việt Nam "Ngày Thế giới rửa tay với xà phòng" | https://www.cdc.gov/clean-hands/globalhandwashingday/index.html |
| Nước rửa tay Fuwa3e: dịu da tay, có can 3,8L và refill 10L, xoa 20 giây | đúng theo mô tả sản phẩm và bảng giá 30/11 | `03-mo-ta-moi.md` mục 8; `du-lieu-web-30-11.csv` |

## Bài 04. Dọn nhà khi có trẻ nhỏ

| Ý trong bài | Kết quả | Nguồn |
|---|---|---|
| "AAP, UNICEF, WHO đều nhắc giữ nơi bé sinh hoạt gọn sạch và rửa tay cho bé" | bỏ phần gắn tên tổ chức (không tìm thấy trang nói đúng như vậy); giữ ý chung | — |
| Để chai nước lau cao, ngoài tầm tay bé | sửa: AAP khuyên giữ trong chai gốc, tủ có khoá, ngoài tầm mắt và tầm tay trẻ | https://www.healthychildren.org/English/safety-prevention/all-around/pages/Poison-Prevention.aspx |
| Không rót đồ tẩy rửa vào chai nước uống, hộp đựng thức ăn | thêm (AAP) | như trên |
| Không trộn hai loại sản phẩm | đúng (lời khuyên chung, không gắn tổ chức) | — |
| Nước lau đa năng dùng được cho đồ chơi của bé | đúng theo mô tả sản phẩm; sửa cách dùng cho khớp mô tả | `03-mo-ta-moi.md` mục 6 |
| Nước lau sàn Sả chanh: pha theo tỉ lệ, có refill 10L | đúng | `03-mo-ta-moi.md` mục 5; `du-lieu-web-30-11.csv` |
| FAQ: không có con số cố định cho số lần lau sàn | đúng (không tìm thấy khuyến nghị chính thức nào) | — |

Nguồn trang chủ WHO, UNICEF đã bỏ; thêm trang rửa tay của CDC.

## Bài 05. Chăm tóc mùa hanh khô

| Ý trong bài | Kết quả | Nguồn |
|---|---|---|
| "AAD khuyên tránh gội nước quá nóng" | sửa: trang tóc của AAD không nói ý này; dẫn trang da khô của AAD (tắm nhanh bằng nước ấm) | https://www.aad.org/public/everyday-care/skin-care-basics/dry/dermatologists-tips-relieve-dry-skin |
| Tập trung dầu gội vào da đầu | đúng, gắn tên AAD | https://www.aad.org/public/everyday-care/hair-scalp-care/hair/healthy-hair-tips |
| FAQ: gội mấy lần một tuần | sửa: thêm AAD (da đầu dầu có thể gội mỗi ngày; tóc khô, xoăn gội thưa hơn) | như trên |
| Lau tóc không chà mạnh | đúng (AAD: quấn khăn cho thấm, không chà) | https://www.aad.org/public/everyday-care/hair-scalp-care/hair/habits-that-damage-hair |
| "Tóc ướt dễ gãy hơn tóc khô" | bỏ (không có trong nguồn đã đọc) | — |
| Sấy ở mức nhiệt thấp | đúng; thêm AAD "để tóc tự khô khi có thể, nhiệt thấp nhất" (cả FAQ) | như trên |
| Chải tóc ướt bằng lược thưa | sửa: AAD nói tóc thẳng để khô bớt rồi mới chải lược thưa | như trên |
| Buộc tóc chặt làm hại tóc | đúng (AAD), thêm dây buộc có bọc vải | như trên |
| "Sợi tóc không tự bù ẩm như da" | bỏ (không có nguồn) | — |
| "Gội một lần là đủ với phần lớn mọi người" | sửa mềm lại: "tóc không quá bẩn thì một lần thường là đủ" (kinh nghiệm chung) | — |
| "Đi ngủ tóc ướt dễ gãy" | sửa: chỉ giữ ý dễ rối | — |
| "Viện Dinh dưỡng có nhiều tài liệu về bữa ăn cân đối" | sửa: dẫn 10 lời khuyên dinh dưỡng hợp lý đến năm 2030 của Bộ Y tế (QĐ 3594/QĐ-BYT ngày 29/11/2024) | https://daibieunhandan.vn/bo-y-te-dua-ra-10-loi-khuyen-dinh-duong-hop-ly-den-nam-2030-10353975.html |

## Bài 06. Đường hoa dừa

| Ý trong bài | Kết quả | Nguồn |
|---|---|---|
| "Hoa của cây dừa khi cắt sẽ chảy ra nhựa ngọt" | sửa: người ta cắt cuống buồng hoa dừa khi hoa chưa nở để lấy nhựa | kiến thức chung về cách lấy mật hoa dừa |
| Sokfarm giới thiệu đường để thay đường trắng khi pha chế, làm bánh | đúng | `03-mo-ta-moi.md` mục 17 |
| WHO: định nghĩa đường tự do (đường thêm vào, mật ong, siro, nước ép) | đúng | https://www.who.int/news-room/fact-sheets/detail/healthy-diet |
| WHO: đường tự do dưới 10% năng lượng | đúng; thêm: với khoảng 2.000 calo/ngày là chừng 50 g, 12 muỗng cà phê | như trên |
| WHO: dưới 5%, khoảng 25 g, sáu muỗng cà phê | đúng | https://www.who.int/news/item/04-03-2015-who-calls-on-countries-to-reduce-sugars-intake-among-adults-and-children |
| "…với người lớn có cân nặng bình thường" | bỏ (trang WHO đã đọc không ghi) | — |
| FAQ: khuyến nghị áp dụng cho mọi loại đường thêm vào | đúng | WHO (như trên); https://www.who.int/publications/i/item/9789241549028 |
| Bộ Y tế khuyên hạn chế thực phẩm, đồ uống nhiều đường | thêm | https://daibieunhandan.vn/bo-y-te-dua-ra-10-loi-khuyen-dinh-duong-hop-ly-den-nam-2030-10353975.html |

Chỉ số đường huyết (GI): bài **không** nêu và không nên thêm. Con số GI thấp (35) hay được quảng cáo đến từ Cơ quan Dừa Philippines; cơ sở dữ liệu GI của Đại học Sydney ghi 54. Số đo khác nhau nhiều, không đủ để hứa lợi ích sức khoẻ.

## Bài 07. Bữa sáng với granola

| Ý trong bài | Kết quả | Nguồn |
|---|---|---|
| "Viện Dinh dưỡng: mỗi bữa đủ các nhóm" | sửa: dẫn 10 lời khuyên của Bộ Y tế (ăn đa dạng, đủ, cân đối; ăn đủ ba bữa, không bỏ bữa) | https://daibieunhandan.vn/bo-y-te-dua-ra-10-loi-khuyen-dinh-duong-hop-ly-den-nam-2030-10353975.html |
| WHO: người lớn ăn ít nhất khoảng 400 g rau, trái cây | sửa: người từ 10 tuổi trở lên, ít nhất 400 g | https://www.who.int/news-room/fact-sheets/detail/healthy-diet |
| AAP: không cho trẻ nhỏ ăn hạt nguyên (thân bài và FAQ) | sửa: thêm mốc AAP "đến khoảng 4 tuổi trở lên, tuỳ sự phát triển của bé" | https://www.healthychildren.org/English/health-issues/injuries-emergencies/Pages/Choking-Prevention.aspx |
| Uống nước, đừng chỉ uống nước ngọt | sửa: gắn với lời khuyên Bộ Y tế (uống đủ nước, hạn chế đồ uống có đường) | Bộ Y tế (như trên) |
| Granola có năng lượng cao so với thể tích, đọc nhãn khẩu phần | đúng (kiến thức chung) | — |
| Granola BH.Nong: nhóm đồ ăn sáng từ gạo lứt, hạt, yến mạch nướng | đúng | `03-mo-ta-moi.md` mục 18 |
| Sữa hạt BH.Nong pha theo hướng dẫn trên lon | chưa kiểm được (xem cuối tệp) | — |

## Bài 08. Môi khô mùa lạnh

| Ý trong bài | Kết quả | Nguồn |
|---|---|---|
| "Theo AAD, môi không có tuyến tiết dầu nên mất ẩm nhanh" (thân bài và FAQ) | bỏ ý tuyến dầu (trang AAD không nói); giữ "da môi mỏng, dễ mất ẩm" | https://www.aad.org/public/everyday-care/skin-care-basics/dry/heal-dry-chapped-lips |
| Lý do môi khô | sửa: theo AAD là lạnh, khô, nắng, liếm môi | như trên |
| "Món ăn cay, mặn dính vào môi" | bỏ (không có nguồn); thay bằng ý của AAD: dùng tiếp son làm môi xót, rát | như trên |
| Thoa son dưỡng trước khi ngủ, nhiều lần trong ngày | đúng (AAD) | như trên |
| Uống đủ nước | đúng (AAD) | như trên |
| Không liếm môi, không bóc da | đúng (AAD) | như trên |
| "Đặt một bát nước nhỏ" để giữ ẩm phòng | bỏ (không có nguồn); giữ máy tạo ẩm (AAD) | như trên |
| Son dưỡng có SPF 30 khi ra nắng, cả mùa đông | thêm (AAD) | như trên |
| Chọn son theo mùi vị | sửa: AAD khuyên chọn loại không mùi khi môi khô rát, ngưng loại gây xót | như trên |
| "Giữ thói quen vài tuần", "kéo dài nhiều tuần thì đi khám" | sửa: AAD nói phần lớn đỡ sau 2–3 tuần; không đỡ thì đi khám | như trên |
| Combo Pơ Lang 1 thỏi có màu, 1 thỏi không màu | đúng theo tên món | `03-mo-ta-moi.md` mục 13 |

Nguồn WHO trang chủ đổi thành trang "Healthy diet" (bài nhắc khuyến nghị đường của WHO).

## Bài 09. Quà Tết cho bố mẹ

| Ý trong bài | Kết quả | Nguồn |
|---|---|---|
| Tết Đinh Mùi 2027 là ngày 06/02/2027 | đúng | https://thuvienphapluat.vn/hoi-dap-phap-luat/tet-2027-vao-ngay-nao-tet-2027-nam-con-gi-138079418.html |
| Cục An toàn thực phẩm thường nhắc chú ý nhãn mác | sửa: Cục khuyên chọn thực phẩm bao gói có nhãn đầy đủ | https://vneconomy.vn/bo-y-te-khuyen-cao-cac-bien-phap-phong-ngo-doc-thuc-pham-dip-tet.htm (10/02/2024) |
| Nhãn thực phẩm có ngày sản xuất, hạn dùng, thành phần, nơi sản xuất | đúng, ghi rõ theo quy định nhãn hàng hoá (thêm xuất xứ, đơn vị chịu trách nhiệm) | https://thuvienphapluat.vn/van-ban/thuong-mai/nghi-dinh-43-2017-nd-cp-nhan-hang-hoa-346310.aspx |
| Quà ăn uống không thay thuốc hay chế độ ăn bác sĩ dặn | đúng (lời nhắc chung) | — |
| Lịch đặt quà tháng 12 – tháng 1 | đúng với ngày Tết 06/02/2027 | — |

Nguồn "Viện Dinh dưỡng" trang chủ không được bài dẫn tới, đã bỏ.

## Bài 10. Refill giảm rác nhựa

| Ý trong bài | Kết quả | Nguồn |
|---|---|---|
| UNEP: hơn 400 triệu tấn nhựa mỗi năm, phần lớn là đồ ngắn ngày | sửa theo số mới của UNEP: khoảng 430 triệu tấn, khoảng hai phần ba là đồ ngắn ngày | https://www.unep.org/beatplasticpollution |
| Luật BVMT 2020: phân loại rác tại nguồn "áp dụng từ năm 2025", "thường gồm ba nhóm" | sửa: Điều 75 khoản 1 chia ba nhóm (tái chế được, thực phẩm, còn lại); Điều 79 khoản 7 buộc làm chậm nhất 31/12/2024 | https://thuvienphapluat.vn/van-ban/Tai-nguyen-Moi-truong/Luat-so-72-2020-QH14-Bao-ve-moi-truong-431147.aspx |
| Luật sửa đổi | thêm: Quốc hội thông qua ngày 21/11/2026, hiệu lực 1/3/2027; tỉnh quy định cách chia, tối thiểu hai nhóm, có nhóm tái chế được | https://baophapluat.vn/luat-bao-ve-moi-truong-sua-doi-doi-moi-phuong-thuc-quan-ly-thuc-day-chuyen-doi-xanh.html; http://vov.vn/xa-hoi/quoc-hoi-thong-qua-luat-bao-ve-moi-truong-sua-doi-cat-giam-thu-tuc-chuyen-manh-sang-hau-kiem-post1351834.vov |
| Nguồn "Bộ Tài nguyên và Môi trường" | bỏ: bộ này đã hợp nhất thành Bộ Nông nghiệp và Môi trường từ 01/3/2025 | — |
| Giá: nước giặt Cam 500ml 72.000 đ, refill 10L 940.000 đ; lau sàn Sả chanh 1L 98.000 đ, refill 10L 790.000 đ; giá mỗi lít | đúng theo bảng giá web 30/11 | `docs/2026-11-30-san-pham-12-12/du-lieu-web-30-11.csv` |
| Fuwa3e có refill 10L cho nước giặt, lau sàn, rửa tay; có can 3,5L | đúng | như trên |
| FAQ: can 10L rẻ hơn chai nhỏ cùng dòng tính theo lít | đúng theo bảng giá 30/11 | như trên |
| Không rót vào chai nước uống, hũ đựng đồ ăn | thêm (AAP) | https://www.healthychildren.org/English/safety-prevention/all-around/pages/Poison-Prevention.aspx |
| Dùng đúng loại cho từng chai, dán nhãn | đúng | như trên |

## Chưa kiểm được, chủ xem giúp

1. **Giá trong bài 10** khớp bảng giá web ngày 30/11/2026. Giá đổi thì sửa con số và ngày "niêm yết" trong bài trước khi đăng.
2. **Sữa hạt gạo lứt nảy mầm BH.Nong lon 400g** là bột pha hay đồ uống sẵn: chưa rõ. Bài chỉ ghi "pha theo hướng dẫn trên lon". Đối chiếu bao bì; nếu là đồ uống sẵn thì sửa bài 7 (2 chỗ: phần giới thiệu và "Bát sữa hạt ấm").
3. **Luật Bảo vệ môi trường sửa đổi (bài 10)**: chưa có toàn văn chính thức và số hiệu luật. Câu trong bài dựa trên báo Pháp luật Việt Nam (28/11/2026) và VOV. Khi có văn bản trên Cổng Chính phủ hay Thư viện Pháp luật thì thay link báo bằng link văn bản. Nếu bài đăng sau 01/3/2027 thì viết lại câu theo luật mới.
4. **Luật BVMT 2020, Điều 75 và 79**: Thư viện Pháp luật chặn máy đọc; nội dung đã đọc qua bản chép ở hethongphapluat.com. Chủ bấm link Thư viện Pháp luật kiểm lại một lần.
5. **Quyết định 3916/QĐ-BYT (bài 3, 6 bước rửa tay)**: chưa mở được bản gốc (trang chặn máy đọc). Thứ tự 6 bước đã khớp với bài của bệnh viện Vinmec dẫn quy trình Bộ Y tế. Link đang dùng là trang giới thiệu văn bản trên LuatVietnam (tiếng Anh); nên đổi sang bản tiếng Việt nếu có.
6. **Số UNEP 430 triệu tấn, hai phần ba ngắn ngày (bài 10)**: trang UNEP chặn máy đọc; số lấy từ đoạn trích trang Beat Plastic Pollution khi tìm kiếm. Chủ bấm link kiểm.
7. **USDA, mốc cắt 2,5 cm quanh chỗ mốc (bài 1)**: trang USDA chặn máy đọc; đã đối chiếu qua bài của Đại học Connecticut (UConn Extension) dẫn USDA.
8. **WHO, nước pha sữa không dưới 70 °C (bài 2)**: bản PDF của WHO chặn máy đọc; đối chiếu qua bản chép tờ hướng dẫn WHO và trang CDC (CDC ghi 70 °C). Lưu ý: CDC nhấn mạnh mức này cho bé dưới 2 tháng, sinh non, sức đề kháng yếu.
9. **Nghị định 43/2017 (bài 9)**: nội dung nhãn thực phẩm đọc qua bản tóm tắt; kiểm xem đã có nghị định mới nào về nhãn thực phẩm thay thế chưa.
10. **Bài 1 và nước ngâm rửa thực phẩm Fuwa3e**: FDA Hoa Kỳ ghi rửa rau dưới vòi nước là đủ, không cần xà phòng hay nước rửa rau chuyên dụng (https://www.fda.gov/consumers/consumer-updates/7-tips-cleaning-fruits-vegetables). Bài đã viết trung tính ("bước chính là rửa dưới vòi nước", ngâm là tuỳ thói quen). Chủ cân nhắc có muốn giữ đoạn sản phẩm này không.
11. **Son dưỡng Pơ Lang (bài 8)**: bài dẫn AAD "chọn son không mùi khi môi khô rát". Chủ kiểm thành phần son A08 và combo có hương liệu, bạc hà hay không, để câu không lệch với món đang bán. Bài không nói son Pơ Lang có chống nắng.
12. **Dầu gội thảo dược Pơ Lang 300g "có hai loại"** (bài 5): chưa kiểm trên trang sản phẩm.
13. **Sản phẩm đối tác** (BH.Nong, Sokfarm, Pơ Lang): bài chỉ dùng điều có trong mô tả đã duyệt ở `03-mo-ta-moi.md`; chưa gửi đối tác duyệt.
14. Ý "cuống buồng hoa dừa" (bài 6) là kiến thức chung về cách lấy mật hoa dừa; nếu Sokfarm có mô tả quy trình riêng thì dùng chữ của Sokfarm.
