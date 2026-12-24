import { describe, expect, it } from 'vitest';
import { articleBriefProblems, articleClaimReport, type ArticleBrief } from '@tubutree/shared-types';

const base = { title: 'T', description: 'D', bodyHtml: '<p>Sạch.</p>' };
const marks = (over: object) => articleClaimReport({ ...base, ...over }).block.filter((p) => p.reason === 'unverified');

describe('articleClaimReport: dấu [CẦN KIỂM] chặn đăng', () => {
  it('còn dấu trong thân bài: câu báo mang câu đứng trước dấu', () => {
    expect(marks({ bodyHtml: '<p>Mở đầu. Ngâm 3 phút là đủ. [CẦN KIỂM]</p>' })).toEqual([{ field: 'body', sentence: 'Ngâm 3 phút là đủ. [CẦN KIỂM]', reason: 'unverified' }]);
    expect(marks({ bodyHtml: '<p>Ngâm 3 phút là đủ [CẦN KIỂM].</p>' })[0]!.sentence).toBe('Ngâm 3 phút là đủ [CẦN KIỂM]');
  });

  it('dấu đứng đầu bài thì báo câu đứng sau', () => {
    expect(marks({ bodyHtml: '<p>[CẦN KIỂM] Ngâm 3 phút là đủ.</p>' })[0]!.sentence).toBe('[CẦN KIỂM] Ngâm 3 phút là đủ.');
  });

  it.each([
    ['chữ thường', '[cần kiểm]'],
    ['kèm lời dặn', '[CẦN KIỂM: hỏi lại hãng]'],
    ['chẻ bằng thẻ', '[CẦN <strong>KIỂM</strong>]'],
    ['xuống dòng', '[CẦN<br>KIỂM]'],
    ['dấu tổ hợp', '[CẦN KIỂM]'.normalize('NFD')],
    ['mã ký tự', '&#91;CẦN&nbsp;KIỂM&#93;'],
    ['không dấu', '[CAN KIEM]'],
    ['ngoặc tròn viết hoa', '(CẦN KIỂM)'],
    ['ngoặc tròn kèm lời dặn', '(CẦN KIỂM: hỏi hãng)'],
    ['ngoặc tròn "CẦN KIỂM TRA"', '(CẦN KIỂM TRA)'],
    ['dấu nối', '[CẦN-KIỂM]'],
    ['gạch dưới', '[CẦN_KIỂM]'],
    ['dấu sao', '[*CẦN KIỂM*]'],
    ['ngoặc vuông toàn khổ', '［CẦN KIỂM］'],
    ['ngoặc kiểu Nhật', '【CẦN KIỂM】'],
    ['chữ đứng trước', '[Câu này CẦN KIỂM]'],
    ['không ngoặc', 'CẦN KIỂM'],
  ])('nhận dạng %s', (_n, mark) => {
    expect(marks({ bodyHtml: `<p>Ngâm 3 phút ${mark}</p>` })).toHaveLength(1);
  });

  it('mọi ô khách đọc đều bị xét, kể cả nhãn nguồn', () => {
    const m = 'x [CẦN KIỂM]';
    const r = marks({ title: m, description: m, coverAlt: m, faq: [{ q: m, a: m }], expertTitle: m, sources: [{ label: m }] });
    expect(r.map((p) => p.field)).toEqual(['title', 'description', 'coverAlt', 'faq', 'faq', 'expert', 'source']);
  });

  it('câu thường "cần kiểm tra" không bị chặn', () => {
    expect(marks({ bodyHtml: '<p>Bạn cần kiểm tra nhãn (cần kiểm tra hạn dùng) trước khi mua.</p>' })).toEqual([]);
    expect(marks({ bodyHtml: '<h2>5 ĐIỀU CẦN KIỂM TRA KHI MUA</h2><p>[CẦN KIỂM SOÁT CÂN NẶNG]</p><p>[Ảnh: bạn cần kiểm tra nhãn]</p>' })).toEqual([]);
  });

  it('bài đầy dấu vẫn xét xong nhanh', () => {
    const t = Date.now();
    expect(marks({ bodyHtml: `<p>${'[CẦN KIỂM] '.repeat(18_000)}</p>` }).length).toBeGreaterThan(0);
    expect(Date.now() - t).toBeLessThan(1500);
  });
});

describe('articleBriefProblems', () => {
  const ok: ArticleBrief = {
    question: 'Rửa bình sữa bao lâu một lần?',
    type: 'QUICK',
    sources: [
      { label: 'Bộ Y tế', url: 'https://moh.gov.vn/a' },
      { label: 'WHO', url: 'https://who.int/b' },
    ],
    ownFacts: [{ kind: 'STAFF', detail: 'Nhân viên khuyên phơi úp bình.' }],
  };

  it('phiếu đủ thì rỗng', () => {
    expect(articleBriefProblems(ok)).toEqual([]);
  });

  it('nêu từng mục còn thiếu', () => {
    expect(articleBriefProblems({ ...ok, question: ' ' }).join()).toContain('câu hỏi');
    expect(articleBriefProblems({ ...ok, sources: ok.sources.slice(0, 1) }).join()).toContain('2 nguồn');
    expect(articleBriefProblems({ ...ok, ownFacts: [] }).join()).toContain('thông tin riêng');
    expect(articleBriefProblems({ ...ok, sources: [ok.sources[0]!, { label: 'x', url: 'ftp://a' }] }).join()).toContain('nguồn');
  });

  it('một địa chỉ ghi hai lần chỉ tính một nguồn', () => {
    const twice = [ok.sources[0]!, { label: 'Tên khác', url: 'https://MOH.gov.vn/a/#muc-2' }];
    expect(articleBriefProblems({ ...ok, sources: twice }).join()).toContain('trùng');
  });

  it('ảnh tự chụp phải có link https', () => {
    expect(articleBriefProblems({ ...ok, ownFacts: [{ kind: 'PHOTO', detail: 'Bình phơi úp.' }] }).join()).toContain('ảnh');
    expect(articleBriefProblems({ ...ok, ownFacts: [{ kind: 'PHOTO', detail: 'Bình phơi úp.', imageUrl: 'http://a.vn/x.jpg' }] }).join()).toContain('ảnh');
    expect(articleBriefProblems({ ...ok, ownFacts: [{ kind: 'PHOTO', detail: 'Bình phơi úp.', imageUrl: 'https://a.vn/x.jpg' }] })).toEqual([]);
  });
});
