import { baseSlug, claimsIn, parseStoryConfig, STORY_PARTS, type ProductStoryConfig } from '@tubutree/shared-types';
import { storyPartGaps, storyPartHeading } from './story-parts';

/**
 * Câu chuyện viết sẵn cho món thật trên PROD, mỗi món đủ 5 phần (`STORY_PARTS`): một câu ngắn và một ảnh thật cho từng phần. Khoá theo slug gốc,
 * `findStoryPreset` bỏ hậu tố băm Pancake rồi mới tra. Thêm hay bớt món thì sửa cả `story-slugs.ts`.
 *
 * Chữ chỉ lấy từ mô tả món trong catalog và chữ in trên nhãn; không có công dụng sức khoẻ, chứng nhận hay vùng miền (cần giấy tờ).
 * Món chưa biết hạn dùng hoặc chưa đủ ảnh thì không đưa vào đây.
 *
 * Ảnh đều đang có trong catalog. Đường dẫn `/public-image/...` trỏ theo ô ảnh của món, nên khi catalog thay ảnh ở ô đó thì ảnh của phần đổi theo:
 * chạy `scripts/audit/story-images.ts` trước khi lên bản để biết ô nào đã đổi.
 */

/** Ảnh và vùng cắt: [url, xPct, yPct, wPct], xem `StoryPhotoCrop`. */
type Photo = readonly [url: string, xPct: number, yPct: number, wPct: number];
type Part = readonly [body: string, photo: Photo];

function story(...parts: readonly [what: Part, made: Part, use: Part, size: Part, who: Part]): ProductStoryConfig {
  const steps = STORY_PARTS.map((part, i) => {
    const [body, [photoUrl, xPct, yPct, wPct]] = parts[i]!;
    return { part, title: storyPartHeading(part), body, layers: [], photoUrl, crop: { xPct, yPct, wPct } };
  });
  return { version: 1, enabled: true, scenes: [{ kind: 'ingredient_assembly', steps }] };
}

const cdn = (path: string): string => `https://content.pancake.vn/${path}.png`;
const own = (idAndSlot: string, v: string): string => `/public-image/product/${idAndSlot}?v=${v}`;

const shelfLife = (pack: string, months: number, opened?: number): string => `${pack}. Hạn dùng ${months} tháng${opened ? `, mở nắp thì dùng trong ${opened} tháng` : ''}.`;

// ── Fuwa3e ──
const PINEAPPLE: Photo = ['https://content.pancake.vn/2-25/2025/8/14/9cc2e9fd6fd3ae8035f1389ddeccdfab7588a246.jpg', 7.4, 55, 23.5];
const DISH_SINK = own('cmvn81nxx002665jfr6lhogso/0', '3195010a23647612');
const DISH_500 = own('cmvn81o9h005b65jfr4itzqbg/0', 'a7af5cab5ebee044');
const DISH_CAN = cdn('2-2601/2026/1/5/67f9cb80ef3194d9bde5898bca7dcf6d27f62726');
const DISH_RANGE = cdn('2-2601/2026/1/5/8e646aed270814150e9750d0831288fe7c579345');
const DISH_REFILL = cdn('2-2601/2026/1/5/83990c4d5a39156cd509e7cef27e8a3b2d363c22');
const SOAK_USE = own('cmvn81o9n005e65jfsyfj4hg9/0', 'e9dfd3c971c497b9');
const SOAK_CAN = cdn('2-2601/2026/1/5/94595a54cec28fd424ee17334661c7eb010b782e');
const SOAK_REFILL = cdn('2-2601/2026/1/5/e7e2536e5a00ed6f36203857a297cbf498e5e65c');
const GEL_500 = cdn('2-2608/2026/8/14/0e4c1c9eebdb51f59c6a69ab04f7fc65fd2116e6');
const GEL_2L = own('cmvn81oe9005n65jf9u1p0yan/0', '6fb6bc723f260c1f');
const GEL_MACHINE = own('cmvn81nxl002065jfxr5zndt9/1', 'c8f8a183bb396aa5');
const GEL_MACHINE_10L = own('cmvn81ofc006565jfalr1utya/1', 'f70f67f68255c8a4');
const GEL_REFILL = cdn('2-2608/2026/8/14/aaf2863b97e211bbffea45e6055c230d0f5244d0');
const WIPE_500_A = own('cmvn81o9t005h65jf62sf4s58/1', 'ba16ca5f07e9c030');
const WIPE_500_B = own('cmvn81o9t005h65jf62sf4s58/2', 'dd40dd88b3e0da22');
const WIPE_500_C = own('cmvn81o9t005h65jf62sf4s58/3', '0720626e206c3ca0');
const WIPE_2L = cdn('2-2608/2026/8/14/a75383bd52ca5c4ff85e12da3125df7e244e9619');
const WIPE_2L_USE = own('cmvn81o53003f65jfd0hoi95z/1', '56b8a29d443d3a55');
const WIPE_REFILL = cdn('2-2601/2026/1/5/e65190ec186624017e2ab3cf39d3820d68d83b1f');
const WIPE_REFILL_USE = own('cmvn81ofi006865jfoyqpj3kt/1', 'ffc8e4fb10b6060e');
const FOAM_PAIR = cdn('2-2608/2026/8/14/186927e223c05bf5b211592435ca8d3d673cd22e');
const FOAM_CAN = cdn('2-2608/2026/8/14/97e15b28e4f45b299dd60e0637ffd061ad3ebf9e');
const FOAM_HANDS = own('cmvn81nx8001u65jf4jfrpsru/1', '140b4261574e85c7');
const RINSE_INGREDIENTS = cdn('2-2601/2026/1/5/d4812a163d971253dcc6cdb40a6c4ab8bccecd57');
const RINSE_A = own('cmvn81oez005z65jf1s4wv94c/2', 'b933220b91a1050c');
const RINSE_B = own('cmvn81oez005z65jf1s4wv94c/3', '428ecd7d7f2b1c3f');

const fromPineapple = (extra: string): Part => [`Enzyme lên men từ vỏ dứa${extra}.`, PINEAPPLE];

const dish = (what: Part, size: Part, who: Part, use: Photo = [DISH_SINK, 22, 43, 62]): ProductStoryConfig =>
  story(what, fromPineapple(', thêm bồ hòn và hương dứa'), ['Nhỏ vài giọt lên miếng rửa ướt, rửa chén rồi xả lại bằng nước.', use], size, who);

const soak = (what: Photo, size: Part, who: Part): ProductStoryConfig =>
  story(['Nước pha loãng để ngâm rửa rau củ, trái cây, thịt cá trước khi nấu.', what], fromPineapple(', không có mùi hắc'), ['Pha 50ml với 2 lít nước, ngâm 30 phút rồi rửa lại bằng nước.', [SOAK_USE, 36, 22, 62]], size, who);

const gel = (what: Photo, machine: string, size: Part, who: string): ProductStoryConfig =>
  story(['Gel rửa chén cho máy rửa chén, dùng thay viên rửa.', what], fromPineapple(', làm sạch chén bát trong máy'), ['Đổ gel vào ngăn chất rửa theo vạch, rồi chạy máy như mọi khi.', [machine, 3, 12, 94]], size, [who, [GEL_REFILL, 42, 71, 25]]);

const wipe = (what: Part, use: string, size: Part, who: Part): ProductStoryConfig =>
  story(what, fromPineapple(', thêm hương nhu'), ['Xịt lên bề mặt, chờ vài giây rồi lau bằng khăn ẩm.', [use, 3, 36, 78]], size, who);

const FOAM_USE: Part = ['Nhấn lấy bọt, xoa đều hai tay rồi rửa sạch bằng nước.', [FOAM_PAIR, 34, 74, 22]];

/** Slug gốc → câu chuyện đủ 5 phần. Admin tắt từng món bằng ô "Bật câu chuyện sản phẩm" trong Story Studio rồi Lưu. */
export const FIVE_PART_STORIES: Record<string, ProductStoryConfig> = {
  'nuoc-rua-chen-fuwa3e-100ml': dish(
    ['Nước rửa chén ít bọt, chai nhỏ để dùng thử.', [DISH_RANGE, 26, 70, 36]],
    [shelfLife('Chai 100ml', 24, 6), [DISH_RANGE, 2, 61, 48]],
    ['Hợp khi bạn muốn thử trước rồi mới mua chai lớn.', [DISH_SINK, 2, 15.5, 78]],
  ),
  'nuoc-rua-chen-fuwa3e-500ml': dish(
    ['Nước rửa chén ít bọt, thoảng hương dứa.', [DISH_500, 2, 15.5, 78]],
    [shelfLife('Chai 500ml', 24, 6), [DISH_RANGE, 2, 61, 48]],
    ['Hợp nhà ít người hoặc bếp nhỏ.', [DISH_REFILL, 45, 76.5, 24]],
    [DISH_500, 22, 43, 62],
  ),
  'nuoc-rua-chen-fuwa3e-3-8l': dish(
    ['Nước rửa chén ít bọt, can lớn có vòi nhấn.', [DISH_CAN, 3, 21, 94]],
    [shelfLife('Can 3,8L', 24, 6), [DISH_RANGE, 2, 61, 48]],
    ['Hợp nhà đông người, rửa chén nhiều mỗi ngày.', [DISH_REFILL, 45, 76.5, 24]],
  ),
  'refill-nuoc-rua-chen-fuwa3e-10l': dish(
    ['Nước rửa chén ít bọt, loại 10L để rót lại chai cũ.', [DISH_REFILL, 6, 57, 47]],
    [shelfLife('Loại 10L', 24, 6), [DISH_REFILL, 8, 31, 42]],
    ['Hợp nhà đã quen dùng và muốn giữ lại chai cũ.', [DISH_RANGE, 2, 61, 48]],
  ),
  'nuoc-ngam-rua-thuc-pham-fuwa3e-1l': soak(
    [SOAK_USE, 15, 14, 44],
    [shelfLife('Chai 1L', 36, 6), [SOAK_USE, 15, 11, 80]],
    ['Hợp nhà nấu ăn thường xuyên, hay mua rau quả tươi.', [SOAK_REFILL, 37, 73, 28]],
  ),
  'nuoc-ngam-rua-thuc-pham-fuwa3e-3-8l': soak(
    [SOAK_CAN, 7, 54, 44],
    [shelfLife('Can 3,8L', 36, 6), [SOAK_CAN, 9, 33, 44]],
    ['Hợp nhà đông người, ngâm rau quả mỗi ngày.', [SOAK_REFILL, 37, 73, 28]],
  ),
  'refill-nuoc-ngam-rua-thuc-pham-fuwa3e-10l': soak(
    [SOAK_REFILL, 6, 58, 46],
    [shelfLife('Loại 10L', 36, 6), [SOAK_REFILL, 7, 31, 44]],
    ['Hợp nhà đã quen dùng, muốn rót lại chai cũ.', [SOAK_USE, 48, 60, 48]],
  ),
  'gel-rua-chen-cho-may-fuwa3e-500ml': gel(
    [GEL_500, 36, 33, 62],
    GEL_MACHINE,
    [shelfLife('Chai 500ml', 24, 6), [GEL_MACHINE, 13, 42, 50]],
    'Hợp nhà mới có máy rửa chén hoặc muốn dùng thử gel.',
  ),
  'gel-rua-chen-cho-may-fuwa3e-2000ml': gel(
    [GEL_2L, 10, 40, 36],
    GEL_MACHINE,
    [shelfLife('Can 2 lít (2000ml)', 24, 6), [GEL_MACHINE, 13, 42, 50]],
    'Hợp nhà chạy máy rửa chén mỗi ngày.',
  ),
  'refill-gel-rua-chen-cho-may-fuwa3e-10l': gel(
    [GEL_REFILL, 5, 57, 46],
    GEL_MACHINE_10L,
    [shelfLife('Loại 10L', 24, 6), [GEL_REFILL, 6, 32, 42]],
    'Hợp nhà đã quen dùng, muốn rót lại chai cũ.',
  ),
  'nuoc-lau-da-nang-fuwa3e-500ml': wipe(
    ['Chai xịt lau bếp, bàn ăn, tủ lạnh, lò vi sóng và đồ chơi.', [WIPE_500_B, 5, 27, 90]],
    WIPE_500_C,
    [shelfLife('Chai xịt 500ml', 24, 6), [WIPE_500_A, 8, 20, 88]],
    ['Hợp nhà muốn một chai lau được nhiều chỗ.', [WIPE_500_C, 2, 14, 60]],
  ),
  'lau-da-nang-fuwa3e-2l': wipe(
    ['Nước lau bếp, bàn ăn, tủ lạnh, loại 2L để rót vào chai xịt.', [WIPE_2L, 3, 52, 45]],
    WIPE_2L_USE,
    [shelfLife('Can 2L', 24, 6), [WIPE_2L, 6, 25, 41]],
    ['Hợp nhà lau dọn mỗi ngày, đã có sẵn chai xịt.', [WIPE_2L_USE, 2, 14, 60]],
  ),
  'refill-lau-da-nang-fuwa3e-10l': wipe(
    ['Nước lau bếp, bàn ăn, tủ lạnh, loại 10L để rót vào chai xịt.', [WIPE_REFILL, 6, 57, 46]],
    WIPE_REFILL_USE,
    [shelfLife('Loại 10L', 24, 6), [WIPE_REFILL, 8, 29, 43]],
    ['Hợp nhà đông người, văn phòng hoặc quán ăn.', [WIPE_REFILL_USE, 2, 14, 60]],
  ),
  'nuoc-rua-tay-dang-bot-fuwa3e-300ml': story(
    ['Nước rửa tay nhấn là ra bọt sẵn.', [FOAM_PAIR, 3, 56, 47]],
    fromPineapple(', thêm hương quýt'),
    FOAM_USE,
    [shelfLife('Chai 300ml có vòi', 24, 6), [FOAM_HANDS, 5, 19, 90]],
    ['Hợp nhà có trẻ nhỏ, bé tự bấm lấy bọt được.', [FOAM_HANDS, 32, 19, 36]],
  ),
  'nuoc-rua-tay-dang-bot-fuwa3e-3-8l': story(
    ['Nước rửa tay dạng bọt, can lớn để rót vào chai có vòi.', [FOAM_CAN, 3, 34, 92]],
    fromPineapple(', thêm hương quýt'),
    FOAM_USE,
    [shelfLife('Can 3,8L', 24, 6), [FOAM_CAN, 20, 62, 60]],
    ['Hợp nhà đông người, đã có sẵn chai 300ml.', [FOAM_PAIR, 3, 56, 47]],
  ),
  'nuoc-ho-tro-xa-lam-bong-fuwa3e-500ml': story(
    ['Nước trợ xả làm bóng ly chén, dùng trong máy rửa chén.', [RINSE_A, 5, 29, 88]],
    ['Nước, acid chanh, cồn từ ngô và chất tạo bọt từ dầu dừa.', [RINSE_INGREDIENTS, 28, 76, 26]],
    ['Đổ đầy ngăn làm bóng của máy, rồi chạy máy như mọi khi.', [GEL_MACHINE, 3, 12, 94]],
    [shelfLife('Chai 500ml', 24, 6), [RINSE_B, 12, 31, 80]],
    ['Hợp nhà có máy rửa chén, dùng kèm gel rửa chén.', [GEL_REFILL, 42, 71, 25]],
  ),

  // ── Pơ Lang ──
  'dau-goi-thao-duoc-po-lang-300g': story(
    ['Dầu gội thảo dược, có hai loại Bạc hà và Gừng bưởi.', [own('cmvn81ogm006s65jfyibu07rv/1', 'b9651c53068aa0f7'), 8, 17, 90]],
    ['Bồ kết, vỏ bưởi, hà thủ ô, sả chanh, hương nhu và dầu bơ.', ['https://down-vn.img.susercontent.com/file/vn-11134275-7ra0g-m9zjcp7stzx6d9', 30, 62, 40]],
    ['Làm ướt tóc, nhấn 2 đến 4 lần, xoa đều rồi xả sạch.', [cdn('2-25/2025/5/30/53ccb50fa5c3550ae04b1953bec2339c04466f90'), 38, 17, 36]],
    [shelfLife('Chai 300g', 18), [own('cmvn81ogm006s65jfyibu07rv/2', '828eb492a0852512'), 25, 38, 54]],
    ['Hợp người thích gội bồ kết, vỏ bưởi mà không phải nấu.', ['https://down-vn.img.susercontent.com/file/vn-11134275-7ra0g-m9zjcp7stzzi57', 30, 62, 40]],
  ),
  'dau-rua-mat-po-lang-100ml-55ml': story(
    ['Dầu rửa mặt, dùng ở bước đầu, trước sữa rửa mặt.', [cdn('2-25/2025/5/30/caa7a9bb93635c0f86299afceb80ad03cf288fff'), 10, 20, 86]],
    ['Dầu hạt chanh dây, dầu olive, dầu bơ, vitamin E và hương thảo.', ['https://down-vn.img.susercontent.com/file/vn-11134275-7ra0g-m9zjcp7stzx6d9', 55, 72, 25]],
    ['Tay và mặt khô, nhấn 3 đến 5 lần, xoa đều, thêm nước rồi rửa.', [cdn('2-25/2025/5/30/caa7a9bb93635c0f86299afceb80ad03cf288fff'), 36, 20, 30]],
    [shelfLife('Chai 55ml và 100ml', 24, 12), [cdn('2-25/2025/5/30/c258377766ff6d51644e838ee3f77b9323b7725f'), 30, 50, 40]],
    ['Hợp người trang điểm hoặc thoa kem chống nắng mỗi ngày.', [cdn('2-25/2025/5/30/a11aed28e27fe4e19162dd896129475f73b00e98'), 20, 22, 66]],
  ),
  'bo-3-chai-du-lich-po-lang-sua-rua-mat-nuoc-tay-trang-dau-goi': story(
    ['Bộ ba chai nhỏ: sữa rửa mặt, nước tẩy trang và dầu gội.', [own('cmx38wyuz01mpew2ceturw106/1', 'c8092c44fdc92837'), 3, 20, 94]],
    ['Rau má, tinh dầu cam, chanh; dầu gội có bồ kết, vỏ bưởi.', [own('cmx38wyuz01mpew2ceturw106/2', '02caf266d7c11487'), 30, 60, 40]],
    ['Lau nước tẩy trang bằng bông, rồi rửa lại bằng sữa rửa mặt.', [own('cmx38wyuz01mpew2ceturw106/3', '39d4e56891dc8d68'), 30, 45, 40]],
    [shelfLife('Mỗi chai khoảng 50ml', 24), [own('cmx38wyuz01mpew2ceturw106/0', '56c2dd148c89ee29'), 22, 42, 56]],
    ['Hợp khi đi xa, hoặc muốn thử Pơ Lang trước khi mua chai lớn.', [own('cmx38wyuz01mpew2ceturw106/4', '70f877521750a30f'), 30, 45, 45]],
  ),

  // ── Thực phẩm ──
  'banh-mam-hat-yen-mach-bh-nong': story(
    ['Bánh giòn từ gạo lứt mầm và yến mạch, để ăn vặt.', [cdn('2-25/2025/5/30/ab9928450292e34f56ba03526827f8f28ed892c5'), 10, 25, 84]],
    ['Gạo lứt mầm, yến mạch, mè đen, bột lúa mì, mật mía, muối hầm.', [cdn('2-25/2025/5/30/1fcd0d404106bca6c10ae1300cf2a806de94369d'), 46, 47, 40]],
    ['Mở ra ăn liền. Ăn chưa hết thì đậy kín.', [cdn('2-25/2025/9/25/d4c1e051e7bf8c65e83187709b157aa618d466f5'), 32, 12, 50]],
    [shelfLife('Túi 150g, 300g và hộp thiếc 210g', 6), [cdn('2-25/2025/9/25/9562bad7c028de8f82eea809380982c7a6d7f539'), 8, 25, 78]],
    ['Hợp để ăn xế, mang đi làm, đi học. Bánh có mè và lúa mì.', [cdn('2-25/2025/5/30/5e66967d1e94cd59884e4b57ba632a111e8547da'), 43, 38, 34]],
  ),
  'ca-phe-sau-rieng-thom-beo-durica-le-plateau-hop-g-x-10-goi': story(
    ['Cà phê hoà tan vị sầu riêng, uống nóng hay đá đều được.', [cdn('2-25/2025/9/25/13f5a36c03bcf3ca6fd77e46f638e72345420d95'), 28, 27, 58]],
    ['Cà phê, bột sầu riêng sấy lạnh, đường vàng, bột kem thực vật.', [cdn('2-25/2025/5/30/cc6b083777bbc60f4e0e77deae9a9c7db662303b'), 45, 62, 44]],
    ['Nóng: 1 gói với 75ml nước nóng. Đá: 2 gói với 75ml, thêm đá.', [cdn('2-25/2025/5/30/6e0e4c13a5f8a7048b3133cbec399c54df0f7f0b'), 12, 36, 52]],
    [shelfLife('Hộp 10 gói, mỗi gói 20g', 18), [cdn('2-25/2025/9/25/b48edfbae1f5726c73bf4fdefcf72826d7388e33'), 54, 35, 42]],
    ['Hợp người thích cà phê ngọt béo, cần pha nhanh.', [cdn('2-25/2025/5/30/145248997f9183cc8a5644a2e4f021bb6a328ae4'), 3, 60, 38]],
  ),
  'duong-hoa-dua-sokfarm': story(
    ['Đường làm từ mật hoa dừa, dùng thay đường trắng.', [cdn('2-25/2025/5/30/f7e5b05bf2e2a3a74162f6520557208aa66df676'), 10, 14, 84]],
    ['Mật hoa dừa, để lại hương thơm của dừa trong đường.', [own('cmvn81ow0009q65jfcrmibgsj/1', '20ac33760b755b00'), 12, 36, 80]],
    ['Pha cà phê, sữa hạt, nấu chè, làm bánh như đường thường.', [own('cmvn81ow0009q65jfcrmibgsj/2', 'b1cb31ae814367c4'), 15, 37, 78]],
    [shelfLife('Túi 300g, 1kg và 5kg', 24), [own('cmvn81ow0009q65jfcrmibgsj/3', '02a8fb1e4bc2ad9b'), 56, 36, 42]],
    ['Hợp người hay pha đồ uống, nấu chè, làm bánh ở nhà.', [own('cmvn81ow0009q65jfcrmibgsj/2', 'b1cb31ae814367c4'), 50, 14, 46]],
  ),
};

/** Câu chuyện viết sẵn của một slug. Tra bằng `hasOwnProperty` theo đúng slug gốc, không khớp mờ, nên món khác không vô tình nhận nhầm. */
export function findStoryPreset(slug: string): ProductStoryConfig | undefined {
  const key = baseSlug(slug);
  return Object.prototype.hasOwnProperty.call(FIVE_PART_STORIES, key) ? FIVE_PART_STORIES[key] : undefined;
}

/** Bộ kiểm cuối cho một cấu hình sắp ghi lên PROD: hợp lệ, đủ 5 phần, chữ không có tuyên bố cần giấy tờ. Rỗng là sạch. */
export function storyDraftProblems(cfg: ProductStoryConfig): string[] {
  const parsed = parseStoryConfig(cfg);
  if (!parsed.ok) return [`cấu hình không hợp lệ: ${parsed.error}`];
  const texts = parsed.value.scenes.flatMap((sc) => (sc.kind === 'ingredient_assembly' ? sc.steps.map((s) => s.body) : []));
  return [
    ...storyPartGaps(parsed.value).map((g) => `phần "${storyPartHeading(g.part)}" thiếu ${g.missing.map((m) => (m === 'text' ? 'câu' : 'ảnh')).join(' và ')}`),
    ...texts.filter((t) => claimsIn(t).length > 0).map((t) => `"${t}": có lời cần giấy tờ`),
  ];
}
