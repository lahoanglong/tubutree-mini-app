import { BadRequestException } from '@nestjs/common';
import { COMMENT_MAX, COMMENT_MIN, prepareCommentBody } from './article-comment-text';

/** Xử lý chữ bình luận bài Cẩm nang: bỏ HTML, che SĐT/email TRƯỚC khi lưu, quyết định giữ lại chờ duyệt. Số điện thoại trong test là số bịa. */
const prep = (raw: unknown, kw?: readonly string[]) => prepareCommentBody(raw, kw);

describe('độ dài và kiểu', () => {
  it('hằng số 2..1000', () => {
    expect([COMMENT_MIN, COMMENT_MAX]).toEqual([2, 1000]);
  });

  it('không phải chuỗi, rỗng, toàn khoảng trắng, 1 ký tự: 400', () => {
    for (const raw of [undefined, null, 5, {}, '', '   ', '\n\t', 'a', ' a ']) {
      expect(() => prep(raw)).toThrow(BadRequestException);
    }
  });

  it('đúng 2 và đúng 1000 ký tự qua; 1001 bị 400', () => {
    expect(prep('ab').body).toBe('ab');
    expect(prep('x'.repeat(1000)).body).toHaveLength(1000);
    expect(() => prep('x'.repeat(1001))).toThrow(BadRequestException);
  });

  it('chỉ chữ trong thẻ HTML thì sau khi gỡ thẻ là rỗng: 400', () => {
    expect(() => prep('<b></b><script></script>')).toThrow(BadRequestException);
  });
});

describe('làm sạch', () => {
  it('gỡ thẻ HTML (cả thẻ lồng), giữ chữ; gộp khoảng trắng đầu cuối và dòng trống thừa; CRLF về LF', () => {
    expect(prep('<b>Bài hay</b> quá').body).toBe('Bài hay quá');
    expect(prep('<<b>script>alert(1)</script>ok bài').body).not.toMatch(/<\/?script/i);
    expect(prep('  dòng 1 \r\n\r\n\r\n\r\ndòng 2  ').body).toBe('dòng 1\n\ndòng 2');
  });

  it('bình luận bình thường tiếng Việt giữ nguyên và không bị giữ lại', () => {
    const out = prep('Cảm ơn bài viết, mình đã thử nước rửa chén này và thấy rất ổn ạ!');
    expect(out).toEqual({ body: 'Cảm ơn bài viết, mình đã thử nước rửa chén này và thấy rất ổn ạ!', hold: null });
  });
});

describe('che SĐT và email trước khi lưu', () => {
  it('SĐT các kiểu viết bị che (chữ số thô không còn trong kết quả), phần chữ còn lại giữ nguyên', () => {
    for (const raw of ['gọi mình 0912345678 nhé', 'zalo 091 234 5678 nha', 'sdt: 091.234.5678', 'liên hệ +84 912 345 678', 'mình là lan0912345678', 'số 0912 345 678 đó', 'số (091) 234-5678 đó']) {
      const { body } = prep(raw);
      expect([raw, body.replace(/\D/g, '').includes('912345678')]).toEqual([raw, false]);
    }
    expect(prep('gọi mình 0912345678 nhé').body.startsWith('gọi mình ')).toBe(true);
    expect(prep('gọi mình 0912345678 nhé').body.endsWith(' nhé')).toBe(true);
  });

  it('email bị che; chữ có "@" không phải email giữ nguyên', () => {
    const { body } = prep('mail cho mình: lan.nguyen+tubu@gmail.com nhé');
    expect(body).not.toContain('lan.nguyen');
    expect(body).not.toContain('gmail');
    expect(prep('giá 2@3 cái nhé').body).toBe('giá 2@3 cái nhé');
  });

  it('số tiền và năm không bị che nhầm: "giá 125.000đ", "năm 2026", "mua 3 chai"', () => {
    expect(prep('giá 125.000đ, mua từ năm 2026, lấy 3 chai').body).toBe('giá 125.000đ, mua từ năm 2026, lấy 3 chai');
  });
});

describe('giữ lại chờ duyệt (không từ chối)', () => {
  it('từ cấm mặc định → hold "banned", chữ vẫn được lưu (đã che)', () => {
    const out = prep('Mình cho vay nong lãi thấp, ai cần liên hệ');
    expect(out.hold).toBe('banned');
    expect(out.body).toContain('vay nong');
  });

  it('từ cấm cấu hình riêng thay cho mặc định; mảng rỗng tắt lọc từ nhưng vẫn lọc link ngoài', () => {
    expect(prep('khuyến mãi khủng', ['khuyến mãi khủng']).hold).toBe('banned');
    expect(prep('mình cho vay nong', []).hold).toBeNull();
    expect(prep('xem tại https://spam.example/xx', []).hold).toBe('link');
  });

  it('link ngoài whitelist → hold "link"; link tubutree.com hoặc zalo.me thì không', () => {
    expect(prep('xem https://spam.example/abc nhé').hold).toBe('link');
    expect(prep('xem https://tubutree.com/cam-nang/a nhé').hold).toBeNull();
    expect(prep('nhóm https://zalo.me/g/abc nhé').hold).toBeNull();
  });

  it('từ cấm thắng link khi có cả hai (lý do "banned")', () => {
    expect(prep('casino tại https://spam.example').hold).toBe('banned');
  });

  it('từ cấm đứng trong SĐT đã che hay chữ tương tự không gây giữ nhầm: "unisex" không dính "sex"', () => {
    expect(prep('áo unisex đẹp quá').hold).toBeNull();
  });
});

describe('chuẩn hoá Unicode trước khi xét (Opus MED 1, 2, LOW)', () => {
  it('chữ fullwidth: từ cấm vẫn bị bắt và chữ lưu là chữ đã chuẩn hoá', () => {
    expect(prep('mua o ｃａｓｉｎｏ nhe', ['casino'])).toEqual({ body: 'mua o casino nhe', hold: 'banned' });
  });

  it('link fullwidth ngoài whitelist bị giữ lại chờ duyệt', () => {
    const out = prep('xem ｈｔｔｐｓ：／／ｅｖｉｌ．ｅｘａｍｐｌｅ／ab');
    expect(out.hold).toBe('link');
    expect(out.body).toContain('https://evil.example/ab');
  });

  it('SĐT xen ký tự zero-width (200B, 2060, FEFF, ZWJ, ZWNJ) vẫn bị che, không chữ số thô nào vào chữ lưu', () => {
    for (const z of ['​', '⁠', '﻿', '‍', '‌']) {
      const out = prep(`goi ${'0912000111'.split('').join(z)} nhe`);
      expect(out.body.replace(/\D/g, '')).toBe('111'); // che kiểu "*******111": còn 3 số cuối như các ô khác
      expect(out.body).not.toMatch(/\p{Cf}/u);
    }
  });

  it('ký tự định dạng (Cf) bị bỏ khỏi chữ lưu, chữ tiếng Việt và xuống dòng giữ nguyên', () => {
    expect(prep('Bài​ hay\nquá‮').body).toBe('Bài hay\nquá');
  });

  it('từ cấm bị chèn zero-width giữa chữ vẫn bị bắt', () => {
    expect(prep('ca​si​no', ['casino']).hold).toBe('banned');
  });

  it('độ dài xét SAU khi chuẩn hoá và che: 400, không để Prisma ném 500', () => {
    expect(() => prep('ﷺ'.repeat(999))).toThrow(BadRequestException);
    expect(() => prep('a@b.cc '.repeat(140))).toThrow(BadRequestException);
  });

  it('thân sau chuẩn hoá đúng 1000 ký tự vẫn qua', () => {
    expect(prep('ｘ'.repeat(1000)).body).toHaveLength(1000);
  });
});

describe('tên miền trần ngoài whitelist (Opus LOW)', () => {
  it('giữ lại chờ duyệt: evil.example/khuyen-mai, t.me/abc, site.com, www.x.vn', () => {
    for (const t of ['xem evil.example/khuyen-mai', 'vào t.me/abc nhé', 'ghé shop-xau.com đi', 'www.hang-gia.vn rẻ lắm', 'bit.ly/3abcd']) {
      expect([t, prep(t).hold]).toEqual([t, 'link']);
    }
  });

  it('không giữ: tubutree.com, zalo.me, email, số thập phân, câu thường', () => {
    for (const t of ['xem tubutree.com/cam-nang nhé', 'nhắn zalo.me/tubutree', 'em là Lan, giá 1.5kg ổn', 'Dùng xong thấy ổn.Cảm ơn shop', 'liên hệ lan@gmail.com']) {
      expect([t, prep(t).hold]).toEqual([t, null]);
    }
  });
});

describe('vòng 2 (Opus): ký tự vô hình KHÔNG thuộc Cf không được che SĐT', () => {
  const INVISIBLE: [string, string][] = [
    ['CGJ U+034F', '͏'],
    ['VS16 U+FE0F', '️'],
    ['Hangul filler U+3164', 'ㅤ'],
    ['Hangul filler U+FFA0', 'ﾠ'],
    ['braille trống U+2800', '⠀'],
    ['Khmer U+17B4', '឴'],
    ['Mongolian VS U+180B', '᠋'],
    ['dấu nặng sau số U+0323', '̣'],
    ['dấu kết hợp U+0301 sau số', '́'],
  ];
  it.each(INVISIBLE)('SĐT xen %s: bị che, chỉ còn 3 số cuối', (_n, ch) => {
    const out = prep(`goi ${'0912000111'.split('').join(ch)} nhe`);
    expect([_n, out.body.replace(/\D/g, '')]).toEqual([_n, '111']);
  });

  it('từ cấm xen ký tự vô hình vẫn bị bắt (bỏ chứ không đổi thành khoảng trắng)', () => {
    for (const ch of ['͏', '️', 'ㅤ', '⠀']) expect([ch, prep(`ca${ch}si${ch}no`, ['casino']).hold]).toEqual([ch, 'banned']);
  });

  it('dấu kết hợp của tiếng Việt sau CHỮ vẫn giữ nguyên (chỉ bỏ dấu đứng sau chữ số)', () => {
    expect(prep('Cảm ơn bài viết rất hữu ích ạ').body).toBe('Cảm ơn bài viết rất hữu ích ạ');
    expect(prep('Giá 2 chai rẻ ạ').body).toBe('Giá 2 chai rẻ ạ');
  });
});

describe('vòng 2 (Opus): tên miền trần không bắt nhầm tiếng Việt không dấu', () => {
  it('không giữ: "Cam on shop.Me ...", "qua.co the", "xong.To lam", "ver 1.2.in"', () => {
    for (const t of ['Cam on shop.Me minh thich lam', 'cay dep qua.co the tuoi 2 lan', 'tuoi xong.To lam roi', 'ver 1.2.in', 'ok.Be nhe']) {
      expect([t, prep(t).hold]).toEqual([t, null]);
    }
  });
  it('vẫn giữ: đuôi trùng chữ Việt khi có "/", "www." hoặc nhãn dài; đuôi thường vẫn giữ kể cả viết hoa', () => {
    for (const t of ['xem shop.me/abc', 'vao www.hang.co di', 'vao www.ab.co di', 'ghe shop-xau.me di', 'xem EVIL.COM', 'vao Hang-gia.Vn']) {
      expect([t, prep(t).hold]).toEqual([t, 'link']);
    }
  });
});

describe('vòng 3 (Opus): tên miền trần đuôi trùng chữ Việt', () => {
  it('có đường dẫn hoặc www.: LUÔN giữ, bất kể hoa thường', () => {
    for (const t of ['vao t.Me/lua-group', 'vao T.ME/abc', 'www.Shop.Co nhe', 'vao evil.Co/x', 'ghe Evil.In/x', 'vao t.me/xyz', 'vao WWW.ab.CO di']) {
      expect([t, prep(t).hold]).toEqual([t, 'link']);
    }
  });

  it('đuôi VIẾT HOA TOÀN BỘ (không phải Title-case) vẫn giữ: EVILSHOP.CO', () => {
    expect(prep('vao EVILSHOP.CO').hold).toBe('link');
  });

  it('chỉ đuôi Title-case, không đường dẫn, không www: bỏ qua ("shop.Me minh thich")', () => {
    expect(prep('Cam on shop.Me minh thich lam').hold).toBeNull();
    expect(prep('tuoi xong.To lam roi').hold).toBeNull();
  });
});

describe('vòng 3 (Opus): từ cấm nhiều chữ bị tách bằng ký tự trắng nhìn thấy được', () => {
  it('braille/Hangul filler giữa hai chữ và dấu cách đôi vẫn bị bắt', () => {
    for (const t of ['can vay⠀nong gap', 'can vayㅤnong gap', 'can vayﾠnong gap', 'can vay  nong gap', 'can vay ⠀ nong gap']) {
      expect([t, prep(t, ['vay nong']).hold]).toEqual([t, 'banned']);
    }
    expect(prep('choi cá⠀độ di', ['cá độ']).hold).toBe('banned');
  });

  it('chữ lưu vẫn bỏ hẳn ký tự trắng (không đổi thành dấu cách) để che SĐT', () => {
    expect(prep('mua 2⠀cay').body).toBe('mua 2cay');
  });
});

describe('vòng 3 (Opus nit): emoji không bị phá', () => {
  it('trái tim VS16, gia đình ZWJ giữ nguyên; keycap số thành số trần', () => {
    expect(prep('Đẹp quá ❤️ cảm ơn').body).toBe('Đẹp quá ❤️ cảm ơn');
    expect(prep('nhà mình 👨‍👩‍👧 nhé').body).toBe('nhà mình 👨‍👩‍👧 nhé');
    expect(prep('top 1️⃣ luôn').body).toBe('top 1 luôn');
  });

  it('SĐT viết bằng keycap hoặc xen VS16/ZWJ sau chữ số vẫn bị che', () => {
    for (const ch of ['️', '‍', '️‍']) {
      const out = prep(`goi ${'0912000111'.split('').join(ch)} nhe`);
      expect([ch, out.body.replace(/\D/g, '')]).toEqual([ch, '111']);
    }
  });

  it('ZWJ không đi giữa hai emoji (dùng để giấu) bị bỏ', () => {
    expect(prep('a‍b ok').body).toBe('ab ok');
  });
});

describe('vòng 3 (Opus nit): số giả dạng', () => {
  it('chữ số vòng tròn đen ⓿❶–❾ được đưa về chữ số nên SĐT bị che', () => {
    const out = prep('goi ⓿❾❶❷⓿⓿⓿❶❶❶ nhe');
    expect(out.body.replace(/\D/g, '')).toBe('111');
  });
  it('U+1D159 giữa các chữ số bị bỏ', () => {
    const out = prep(`goi ${'0912000111'.split('').join('\u{1D159}')} nhe`);
    expect(out.body.replace(/\D/g, '')).toBe('111');
  });
});

describe('vòng 4 (Opus): nhãn có chữ số không được hưởng miễn Title-case', () => {
  it('Lua88.Co, nha-cai88.Me, 88win.To bị giữ; chữ Việt thuần Title-case vẫn qua', () => {
    for (const t of ['vao Lua88.Co di', 'ghe nha-cai88.Me nhe', 'vao 88win.To', 'vao Lua88.Co']) expect([t, prep(t).hold]).toEqual([t, 'link']);
    for (const t of ['Cam on shop.Me minh thich lam', 'tuoi xong.To lam roi', 'Cam on Shop.Me ban']) expect([t, prep(t).hold]).toEqual([t, null]);
  });
});

describe('chữ rác → hold "spam"', () => {
  it.each(['Haaaaaaaaaa quá', 'mua mua mua mua mua mua ngay', 'BÀI NÀY RẤT TỐT AI CŨNG NÊN ĐỌC NGAY'])('%s', (t) => {
    expect(prepareCommentBody(t).hold).toBe('spam');
  });
  it('bình luận thường và viết hoa ngắn không bị giữ', () => {
    for (const t of ['Cảm ơn bài viết, rất hữu ích!', 'OK nhé', 'Mình dùng thử rồi, hiệu quả thật sự.']) expect(prepareCommentBody(t).hold).toBeNull();
  });
  it('từ cấm và link vẫn đứng trước', () => {
    expect(prepareCommentBody('xem http://evil.example/x aaaaaaaaaa').hold).toBe('link');
  });
});
