import { RETURN_WINDOW_DAYS, returnWindowProblems } from './return-window-claim';

describe('returnWindowProblems', () => {
  it('chính sách là 7 ngày', () => {
    expect(RETURN_WINDOW_DAYS).toBe(7);
  });

  it('chặn câu hứa đổi trả 15 ngày và nêu số ngày đúng', () => {
    const r = returnWindowProblems('• Hỗ trợ đổi trả trong 15 ngày nếu sản phẩm có lỗi từ nhà sản xuất hoặc vận chuyển.');
    expect(r).toHaveLength(1);
    expect(r[0]).toContain('15 ngày');
    expect(r[0]).toContain('7 ngày');
  });

  it('cho qua khi ghi đúng 7 ngày', () => {
    expect(returnWindowProblems('Hỗ trợ đổi trả trong 7 ngày nếu sản phẩm có lỗi.')).toEqual([]);
    expect(returnWindowProblems('Đổi trả trong vòng 7 ngày kể từ khi nhận hàng.')).toEqual([]);
  });

  it('không chặn nhầm số ngày không nói về đổi trả', () => {
    expect(returnWindowProblems('Hạn dùng 15 ngày sau khi mở nắp. Giao trong 3 ngày.')).toEqual([]);
    expect(returnWindowProblems('Đổi trả trong 7 ngày. Dùng hết trong 30 ngày kể từ khi mở.')).toEqual([]);
  });

  it('chỉ chặn câu sai, câu đúng bên cạnh vẫn qua', () => {
    const r = returnWindowProblems('Đổi trả trong 7 ngày.\nHoàn trả trong 30 ngày nếu lỗi.');
    expect(r).toHaveLength(1);
    expect(r[0]).toContain('30 ngày');
  });

  it('chữ lách vẫn bị chặn: khoảng trắng thừa, dấu tách rời (NFD), đổi/trả, hoàn trả, chữ hoa, trả hàng', () => {
    const bad = [
      'Đổi   trả  trong   15   ngày',
      'Đổi trả trong 15 ngày'.normalize('NFD'),
      'Đổi/trả trong 15 ngày',
      'Hoàn trả trong 10 ngày',
      'ĐỔI TRẢ TRONG 30 NGÀY',
      'Trả hàng trong 14 ngày',
      'Đổi trả 1 đổi 1 trong 15 ngày',
    ];
    for (const t of bad) expect(returnWindowProblems(t)).toHaveLength(1);
  });

  it('"N ngày" đứng trước chữ đổi trả trong cùng mệnh đề vẫn bị chặn', () => {
    expect(returnWindowProblems('Trong 15 ngày đầu Tubu Tree đổi trả nếu có lỗi.')).toHaveLength(1);
  });

  it('số ngày của việc khác trong cùng câu (dấu phẩy) hoặc khác thẻ HTML không bị chặn nhầm', () => {
    expect(returnWindowProblems('Đổi trả trong 7 ngày, hoàn tiền trong 3 ngày làm việc.')).toEqual([]);
    expect(returnWindowProblems('Giao trong 3 ngày, đổi trả trong 7 ngày.')).toEqual([]);
    expect(returnWindowProblems('<p>Đổi trả 7 ngày</p><p>Dùng trong 30 ngày</p>')).toEqual([]);
  });

  it('lách bằng &nbsp;, thẻ HTML, số và chữ "ngày" ở hai dòng, "đổi và trả" vẫn bị chặn', () => {
    expect(returnWindowProblems('Đổi trả trong 15&nbsp;ngày')).toHaveLength(1);
    expect(returnWindowProblems('<p>Đổi trả trong <b>15</b> ngày</p>')).toHaveLength(1);
    expect(returnWindowProblems('Đổi trả trong 15\nngày')).toHaveLength(1);
    expect(returnWindowProblems('Đổi và trả trong 15 ngày')).toHaveLength(1);
  });

  it('số ngày theo tham số (khi cấu hình đổi)', () => {
    expect(returnWindowProblems('Đổi trả trong 15 ngày.', 15)).toEqual([]);
    expect(returnWindowProblems('Đổi trả trong 7 ngày.', 15)).toHaveLength(1);
  });

  it('chuỗi rỗng hoặc không có số ngày thì qua', () => {
    expect(returnWindowProblems('')).toEqual([]);
    expect(returnWindowProblems('Hỗ trợ đổi trả nếu sản phẩm lỗi.')).toEqual([]);
  });
});
