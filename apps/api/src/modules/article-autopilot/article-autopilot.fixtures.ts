import type { DraftBrief } from './article-autopilot.rules';

/** Dữ liệu mẫu chung cho hai spec của việc tự soạn bài. */
export const KEYWORD = 'làm sạch bếp nhiều dầu mỡ';

export const BRIEF: DraftBrief = {
  keyword: KEYWORD,
  cluster: 'NHA_SACH',
  topics: [
    { id: 't0', slug: 'song-xanh', name: 'Sống xanh' },
    { id: 't1', slug: 'nha-sach-tre-nho', name: 'Nhà sạch có trẻ nhỏ' },
  ],
  products: [
    {
      id: 'p1',
      slug: 'nuoc-lau',
      name: 'Nước lau đa năng 500ml',
      brand: 'Fuwa3e',
      price: 0,
      categoryNames: [],
      shortDesc: 'Lau mặt bếp, bàn ăn.',
      description: null,
      images: ['https://cdn.example/lau-1.jpg', 'https://cdn.example/lau-2.jpg'],
    },
  ],
};

const STEPS = [
  'Dọn hết nồi chảo và đồ khô ra khỏi mặt bếp để có chỗ lau.',
  'Lấy khăn giấy thấm lớp dầu còn đọng trước khi dùng nước.',
  'Xịt nước lau lên khăn ẩm rồi lau theo một chiều từ trong ra ngoài.',
  'Chỗ dầu bám lâu ngày thì đắp khăn ẩm ấm lên một lúc cho mềm.',
  'Lau lại bằng khăn sạch vắt ráo, rồi để mặt bếp khô hẳn.',
  'Khăn đã dính dầu nên giặt riêng, không để chung với khăn lau bàn ăn.',
];

/** Lời AI đạt mọi kiểm tra. `slug` là món được nhắc, `extra` chen thêm vào cuối thân bài. */
export function goodReply({ slug = 'nuoc-lau', extra = '', keyword = KEYWORD, title = 'Làm sạch bếp nhiều dầu mỡ: bắt đầu từ đâu' } = {}): string {
  const paragraph = `<p>${STEPS.join(' ')}</p>`;
  return JSON.stringify({
    title,
    description: 'Cách làm sạch bếp nhiều dầu mỡ theo từng bước dễ làm: thấm dầu, lau khăn ẩm, lau lại cho khô và giữ mặt bếp gọn sau mỗi bữa nấu.',
    outline: ['Chuẩn bị gì', 'Lau theo thứ tự', 'Lỗi hay gặp'],
    bodyHtml:
      `<p>Muốn ${keyword}, bạn thấm hết dầu đọng trước, rồi mới lau bằng khăn ẩm và lau khô lại.</p>` +
      `<h2>Chuẩn bị gì</h2>${paragraph}${paragraph}<p>Bạn có thể dùng nước lau đa năng để lau mặt bếp.</p><p>{{product:${slug}}}</p>` +
      `<h2>Lau theo thứ tự</h2>${paragraph}${paragraph}${paragraph}` +
      `<h2>Lỗi hay gặp</h2>${paragraph}${paragraph}${paragraph}${extra}`,
    faq: [
      { q: 'Nên lau bếp lúc nào?', a: 'Lau ngay sau khi nấu xong và bếp đã nguội.' },
      { q: 'Khăn dính dầu giặt sao?', a: 'Giặt riêng với nước ấm rồi phơi chỗ thoáng.' },
      { q: 'Có cần lau tường cạnh bếp không?', a: 'Có, dầu hay bắn lên tường nên lau cùng lúc cho gọn.' },
    ],
    topic: 'Nhà sạch có trẻ nhỏ',
  });
}
