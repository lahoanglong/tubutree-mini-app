import { parseFfprobeDuration, parseFfprobeSize, posterArgs, transcodeArgs } from './transcode';

const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe('transcodeArgs', () => {
  const args = transcodeArgs('/in/short.mov', '/tmp/out.mp4');

  it('đầu vào ngay sau -i, đầu ra là đối số cuối', () => {
    expect(after(args, '-i')).toBe('/in/short.mov');
    expect(args[args.length - 1]).toBe('/tmp/out.mp4');
  });

  it('H.264 High, CRF 26, preset medium', () => {
    expect(after(args, '-c:v')).toBe('libx264');
    expect(after(args, '-profile:v')).toBe('high');
    expect(args).toContain('-crf');
    expect(after(args, '-crf')).toBe('26');
    expect(after(args, '-preset')).toBe('medium');
  });

  it('AAC 96k và +faststart để phát được khi chưa tải hết tệp', () => {
    expect(after(args, '-c:a')).toBe('aac');
    expect(after(args, '-b:a')).toBe('96k');
    expect(args).toContain('+faststart');
    expect(after(args, '-movflags')).toBe('+faststart');
  });

  it('bộ lọc scale tối đa 720×1280, giữ tỉ lệ, không phóng to, cạnh chẵn', () => {
    const vf = after(args, '-vf');
    expect(vf).toContain('scale=');
    expect(vf).toContain('720');
    expect(vf).toContain('1280');
    expect(vf).toContain('force_original_aspect_ratio=decrease');
    expect(vf).toContain('force_divisible_by=2');
    expect(vf).toContain("min(720,iw)");
  });

  it('ghi đè tệp tạm cũ và chỉ giữ một luồng hình, một luồng tiếng nếu có', () => {
    expect(args[0]).toBe('-y');
    expect(args.join(' ')).toContain('-map 0:v:0');
    expect(args.join(' ')).toContain('-map 0:a:0?');
  });

  it('không bao giờ ghép chuỗi qua shell: đường dẫn có khoảng trắng và ký tự lạ vẫn là một đối số', () => {
    const odd = transcodeArgs('/in/my short $(x).mp4', '/tmp/o ut.mp4');
    expect(odd).toContain('/in/my short $(x).mp4');
    expect(odd).toContain('/tmp/o ut.mp4');
  });
});

describe('posterArgs', () => {
  it('lấy một khung ở giây yêu cầu, rộng 720, ra JPG', () => {
    const args = posterArgs('/in/short.mp4', '/tmp/poster.jpg', 1);
    expect(after(args, '-ss')).toBe('1');
    expect(after(args, '-i')).toBe('/in/short.mp4');
    expect(after(args, '-frames:v')).toBe('1');
    expect(after(args, '-vf')).toBe('scale=720:-2');
    expect(args[args.length - 1]).toBe('/tmp/poster.jpg');
  });

  it('-ss đứng trước -i (tua nhanh) và giây 0 cho video dưới 1 giây', () => {
    const args = posterArgs('/in/a.mp4', '/tmp/p.jpg', 0);
    expect(args.indexOf('-ss')).toBeLessThan(args.indexOf('-i'));
    expect(after(args, '-ss')).toBe('0');
  });

  it('giây âm hoặc không phải số hữu hạn về 0', () => {
    expect(after(posterArgs('/a', '/b', -3), '-ss')).toBe('0');
    expect(after(posterArgs('/a', '/b', Number.NaN), '-ss')).toBe('0');
  });
});

describe('parseFfprobeDuration', () => {
  const probe = (format: unknown, streams?: unknown) => JSON.stringify({ format, ...(streams === undefined ? {} : { streams }) });

  it('đọc duration của format (chuỗi giây thập phân)', () => {
    expect(parseFfprobeDuration(probe({ duration: '12.345000' }))).toBeCloseTo(12.345, 3);
  });

  it('format thiếu duration thì lấy từ luồng hình', () => {
    expect(parseFfprobeDuration(probe({}, [{ codec_type: 'video', duration: '7.5' }]))).toBe(7.5);
    expect(parseFfprobeDuration(probe({ duration: 'N/A' }, [{ codec_type: 'audio', duration: '3' }, { codec_type: 'video', duration: '7.5' }]))).toBe(7.5);
  });

  it('không có luồng hình (chỉ tiếng) → null: không phải video', () => {
    expect(parseFfprobeDuration(probe({ duration: '30' }, [{ codec_type: 'audio' }]))).toBeNull();
  });

  it.each(['', 'not json', '{', 'null', '[]', '{}', '{"format":{}}', '{"format":{"duration":"N/A"}}', '{"format":{"duration":"abc"}}', '{"format":{"duration":"0"}}', '{"format":{"duration":"-4"}}', '{"format":{"duration":"Infinity"}}'])(
    '%p → null',
    (raw) => {
      expect(parseFfprobeDuration(raw)).toBeNull();
    },
  );
});

describe('parseFfprobeSize', () => {
  it('lấy rộng và cao của luồng hình đầu tiên, bỏ qua luồng tiếng', () => {
    const json = JSON.stringify({ streams: [{ codec_type: 'audio' }, { codec_type: 'video', width: 720, height: 1280 }, { codec_type: 'video', width: 1, height: 1 }] });
    expect(parseFfprobeSize(json)).toEqual({ width: 720, height: 1280 });
  });

  it.each(['', 'not json', '{}', '{"streams":[]}', '{"streams":[{"codec_type":"audio"}]}', '{"streams":[{"codec_type":"video"}]}', '{"streams":[{"codec_type":"video","width":0,"height":10}]}', '{"streams":[{"codec_type":"video","width":"720","height":1280}]}'])(
    '%p → null',
    (raw) => {
      expect(parseFfprobeSize(raw)).toBeNull();
    },
  );
});
