import {
  isImportable,
  logStamp,
  MAX_COMPRESSED_BYTES,
  parseImportArgs,
  parseTitlesCsv,
  runImport,
  summaryLine,
  youtubeIdFromName,
  type EncodedClip,
  type ImportPorts,
  type NewClipRecord,
} from './import-core';

describe('parseImportArgs', () => {
  it('đọc --dir, --titles, --limit, --dry-run, --confirm-db (cả dạng --cờ=giá trị) và bỏ dấu -- lẻ của pnpm', () => {
    expect(parseImportArgs(['--', '--dir', '/in', '--titles', 'a.csv', '--limit', '5', '--dry-run', '--confirm-db=host:5432/db'])).toEqual({
      dir: '/in',
      titles: 'a.csv',
      limit: 5,
      dryRun: true,
      confirmDb: 'host:5432/db',
    });
    expect(parseImportArgs(['--dir=/in'])).toEqual({ dir: '/in', dryRun: false });
  });

  it.each([
    [[], /--dir/],
    [['--dir'], /Thiếu giá trị cho --dir/],
    [['--dir', '--dry-run'], /Thiếu giá trị cho --dir/],
    [['--dir', '/in', '--limit', '0'], /--limit/],
    [['--dir', '/in', '--limit', 'abc'], /--limit/],
    [['--dir', '/in', '--apply'], /Tham số không nhận: --apply/],
  ])('%j → lỗi', (argv, message) => {
    expect(() => parseImportArgs(argv as string[])).toThrow(message);
  });
});

describe('isImportable', () => {
  it('nhận .mp4 .mov .webm không phân biệt hoa thường, bỏ tệp ẩn và đuôi khác', () => {
    for (const n of ['a.mp4', 'a.MOV', 'a.WebM', 'tên có dấu cách.mp4']) expect(isImportable(n)).toBe(true);
    for (const n of ['._a.mp4', '.DS_Store', 'a.txt', 'a.mp4.bak', 'mp4', 'a.jpg']) expect(isImportable(n)).toBe(false);
  });
});

describe('parseTitlesCsv', () => {
  const A = 'dQw4w9WgXcQ';
  const B = 'abc_DEF-123';

  it('đọc youtubeId,title; bỏ dòng đầu đề, dòng trống, mã không đúng 11 ký tự và dòng thiếu tiêu đề', () => {
    const csv = `youtubeId,title\n${A},Mẹo rửa chén\n\n${B},Tắm bé mùa lạnh\nshort,Sai mã\n${'x'.repeat(11)},\n`;
    expect([...parseTitlesCsv(csv)]).toEqual([
      [A, 'Mẹo rửa chén'],
      [B, 'Tắm bé mùa lạnh'],
    ]);
  });

  it('tiêu đề trong ngoặc kép có dấu phẩy, ngoặc kép lồng ("") và xuống dòng; CRLF và BOM', () => {
    const csv = `\uFEFF${A},"Rửa chén, lau tay ""nhẹ"" thôi"\r\n${B},"Hai\ndòng"\r\n`;
    expect(parseTitlesCsv(csv).get(A)).toBe('Rửa chén, lau tay "nhẹ" thôi');
    expect(parseTitlesCsv(csv).get(B)).toBe('Hai\ndòng');
  });

  it('tiêu đề thừa dấu phẩy mà không bọc ngoặc kép vẫn được nối lại; mã trùng giữ dòng đầu', () => {
    expect(parseTitlesCsv(`${A},Rửa chén, lau tay\n${A},Dòng sau`).get(A)).toBe('Rửa chén, lau tay');
  });

  it('không có dòng cuối xuống dòng vẫn đọc được; chuỗi rỗng ra Map rỗng', () => {
    expect(parseTitlesCsv(`${A},Tiêu đề`).get(A)).toBe('Tiêu đề');
    expect(parseTitlesCsv('').size).toBe(0);
  });
});

describe('youtubeIdFromName', () => {
  const A = 'dQw4w9WgXcQ';
  const known = new Set([A]);

  it('tìm mã trong tên tệp ở bất kỳ vị trí nào, bỏ đuôi', () => {
    expect(youtubeIdFromName(`${A}.mp4`, known)).toBe(A);
    expect(youtubeIdFromName(`Mẹo rửa chén [${A}].mp4`, known)).toBe(A);
    expect(youtubeIdFromName(`short_${A}_final.mov`, known)).toBe(A);
    expect(youtubeIdFromName(`/ổ/đĩa/${A}.webm`, known)).toBe(A);
  });

  it('không có trong CSV thì không đoán; không có CSV thì không có mã', () => {
    expect(youtubeIdFromName('abc_DEF-123.mp4', known)).toBeNull();
    expect(youtubeIdFromName(`${A}.mp4`, new Set())).toBeNull();
    expect(youtubeIdFromName('ngan.mp4', known)).toBeNull();
  });

  it('đuôi tệp không bị coi là một phần của mã', () => {
    expect(youtubeIdFromName('abcdefghij.mp4', new Set(['abcdefghij.']))).toBeNull();
  });
});

describe('logStamp', () => {
  it('YYYYMMDD-HHmmss theo UTC', () => {
    expect(logStamp(new Date('2026-12-01T03:04:05.678Z'))).toBe('20261201-030405');
  });
});

describe('runImport', () => {
  const A = 'dQw4w9WgXcQ';
  const B = 'abc_DEF-123';
  const PRODUCTS = [
    { id: 'p1', name: 'Sữa tắm bé Pineboo', brand: 'Pineboo' },
    { id: 'p2', name: 'Nước rửa chén', brand: 'Fuwa3e' },
  ];
  const NOW = new Date('2026-12-05T00:00:00Z');

  const encoded = (bytes = 1000, over: Partial<EncodedClip> = {}): EncodedClip => ({ mp4: Buffer.alloc(bytes), jpg: Buffer.from('jpg'), durationSec: 12.4, width: 720, height: 1280, ...over });

  function setup(over: Partial<ImportPorts> = {}) {
    const logs: string[] = [];
    const uploads: { key: string; type: string }[] = [];
    const records: NewClipRecord[] = [];
    let n = 0;
    const ports: ImportPorts = {
      probeSource: jest.fn(async (file: string) => {
        if (file.includes('rac')) throw new Error('Invalid data found when processing input');
        return { durationSec: file.includes('dai') ? 120 : 12.4 };
      }),
      encode: jest.fn(async () => encoded(1000 + n)),
      youtubeIdExists: jest.fn(async () => false),
      signatureExists: jest.fn(async () => false),
      upload: jest.fn(async (key: string, _body: Buffer, type: string) => {
        uploads.push({ key, type });
      }),
      createRecord: jest.fn(async (r: NewClipRecord) => {
        records.push(r);
      }),
      publicUrl: (key) => `https://video.test/${key}`,
      newId: () => `id${++n}`,
      now: () => NOW,
      log: (l) => logs.push(l),
      ...over,
    };
    return { ports, logs, uploads, records };
  }
  const opts = (over = {}) => ({ dryRun: false, titles: new Map([[A, 'Pineboo tắm bé mùa lạnh'], [B, 'Tiêu đề khác']]), products: PRODUCTS, ...over });

  it('2 tệp tốt và 1 tệp rác: 2 nhập, 1 lỗi, vòng lặp chạy tiếp qua tệp rác', async () => {
    const { ports, logs, records } = setup();
    const summary = await runImport(['/in/a.mp4', '/in/rac.mp4', '/in/b.mp4'], opts(), ports);
    expect(summary).toEqual({ imported: 2, skipped: 0, failed: 1 });
    expect(records).toHaveLength(2);
    expect(logs.find((l) => l.startsWith('LỖI rac.mp4'))).toContain('Invalid data');
    expect(ports.encode).toHaveBeenCalledTimes(2);
    expect(summaryLine(summary, false)).toBe('Tóm tắt: đã nhập 2 / bỏ qua 0 / lỗi 1');
  });

  it('lỗi giữa chừng (nén hay tải lên hỏng) cũng chỉ tính một lỗi và không ghi DB cho tệp đó', async () => {
    const { ports, records } = setup({
      encode: jest.fn(async (file: string) => {
        if (file.includes('hong')) throw new Error('ffmpeg: Conversion failed\nmore');
        return encoded();
      }),
    });
    const summary = await runImport(['/in/hong.mp4', '/in/ok.mp4'], opts(), ports);
    expect(summary).toEqual({ imported: 1, skipped: 0, failed: 1 });
    expect(records).toHaveLength(1);
  });

  it('khoá R2 mp4 và jpg cùng mã theo ngày giờ hiện tại; bản ghi mang địa chỉ công khai, số liệu của tệp nén, tiêu đề và sản phẩm gợi ý', async () => {
    const { ports, uploads, records } = setup();
    await runImport([`/in/Short [${A}].mp4`], opts(), ports);
    expect(uploads).toEqual([
      { key: 'clips/2026/12/id1.mp4', type: 'video/mp4' },
      { key: 'clips/2026/12/id1.jpg', type: 'image/jpeg' },
    ]);
    expect(records[0]).toEqual({
      storageKey: 'clips/2026/12/id1.mp4',
      mp4Url: 'https://video.test/clips/2026/12/id1.mp4',
      posterUrl: 'https://video.test/clips/2026/12/id1.jpg',
      durationSec: 12,
      width: 720,
      height: 1280,
      bytes: 1000,
      title: 'Pineboo tắm bé mùa lạnh',
      productIds: ['p1'],
      youtubeId: A,
    });
  });

  it('tệp không có mã YouTube trong CSV: tiêu đề rỗng, không gợi ý sản phẩm, youtubeId null', async () => {
    const { ports, records } = setup();
    await runImport(['/in/IMG_0001.mp4'], opts(), ports);
    expect(records[0]).toMatchObject({ title: '', productIds: [], youtubeId: null });
  });

  it('tiêu đề CSV dài hơn 120 ký tự bị cắt', async () => {
    const { ports, records } = setup();
    await runImport([`/in/${A}.mp4`], opts({ titles: new Map([[A, 'x'.repeat(200)]]) }), ports);
    expect(records[0]!.title).toHaveLength(120);
  });

  it('video dài hơn 90 giây: bỏ qua, không nén, không tải lên', async () => {
    const { ports, logs } = setup();
    const summary = await runImport(['/in/dai.mp4'], opts(), ports);
    expect(summary).toEqual({ imported: 0, skipped: 1, failed: 0 });
    expect(logs[0]).toMatch(/BỎ QUA dai\.mp4: dài 120 giây/);
    expect(ports.encode).not.toHaveBeenCalled();
    expect(ports.upload).not.toHaveBeenCalled();
  });

  it('đúng 90 giây vẫn nhập', async () => {
    const { ports } = setup({ probeSource: jest.fn(async () => ({ durationSec: 90 })) });
    expect(await runImport(['/in/a.mp4'], opts(), ports)).toEqual({ imported: 1, skipped: 0, failed: 0 });
  });

  it('trùng mã YouTube trong DB hoặc trong cùng đợt: bỏ qua trước khi nén', async () => {
    const { ports } = setup({ youtubeIdExists: jest.fn(async (id: string) => id === B) });
    const summary = await runImport([`/in/${A}.mp4`, `/in/${A}-copy.mp4`, `/in/${B}.mp4`], opts(), ports);
    expect(summary).toEqual({ imported: 1, skipped: 2, failed: 0 });
    expect(ports.encode).toHaveBeenCalledTimes(1);
  });

  it('trùng dung lượng và thời lượng của tệp nén với video đã có hoặc vừa nhập: bỏ qua, không tải lên', async () => {
    const { ports, records } = setup({
      encode: jest.fn(async () => encoded(5000)),
      signatureExists: jest.fn(async (bytes: number) => bytes === 9999),
    });
    const summary = await runImport(['/in/a.mp4', '/in/b.mp4'], opts(), ports);
    expect(summary).toEqual({ imported: 1, skipped: 1, failed: 0 });
    expect(records).toHaveLength(1);

    const second = setup({ encode: jest.fn(async () => encoded(9999)), signatureExists: jest.fn(async (bytes: number) => bytes === 9999) });
    expect(await runImport(['/in/c.mp4'], opts(), second.ports)).toEqual({ imported: 0, skipped: 1, failed: 0 });
    expect(second.ports.upload).not.toHaveBeenCalled();
  });

  it('tệp nén quá 25 MB: bỏ qua với lời báo dung lượng, không tải lên', async () => {
    const { ports, logs } = setup({ encode: jest.fn(async () => ({ ...encoded(1), mp4: Buffer.alloc(MAX_COMPRESSED_BYTES + 1) })) });
    const summary = await runImport(['/in/a.mp4'], opts(), ports);
    expect(summary).toEqual({ imported: 0, skipped: 1, failed: 0 });
    expect(logs[0]).toMatch(/quá 25 MB/);
    expect(ports.upload).not.toHaveBeenCalled();
  });

  it('chạy thử: chỉ ffprobe và so mã YouTube, không nén, không tải lên, không ghi DB; tóm tắt nói "sẽ nhập"', async () => {
    const { ports, logs } = setup();
    const summary = await runImport([`/in/${A}.mp4`, '/in/rac.mp4', '/in/dai.mp4'], opts({ dryRun: true }), ports);
    expect(summary).toEqual({ imported: 1, skipped: 1, failed: 1 });
    expect(ports.encode).not.toHaveBeenCalled();
    expect(ports.upload).not.toHaveBeenCalled();
    expect(ports.createRecord).not.toHaveBeenCalled();
    expect(logs[0]).toContain('SẼ NHẬP');
    expect(summaryLine(summary, true)).toBe('Tóm tắt: sẽ nhập 1 / bỏ qua 1 / lỗi 1');
  });

  it('tải ảnh bìa lỗi thì không ghi bản ghi và tính một lỗi', async () => {
    const { ports, records } = setup({
      upload: jest.fn(async (key: string) => {
        if (key.endsWith('.jpg')) throw new Error('R2 từ chối');
      }),
    });
    expect(await runImport(['/in/a.mp4'], opts(), ports)).toEqual({ imported: 0, skipped: 0, failed: 1 });
    expect(records).toHaveLength(0);
  });
});
