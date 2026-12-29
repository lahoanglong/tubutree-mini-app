// Ghi kết quả từng ca (và ảnh của ca hỏng) ra một thư mục để job tổng kết ghép thành bảng thử website (scripts/ci/bang-thu.mjs).
import fs from 'node:fs';
import path from 'node:path';

/** Ảnh màn hình ca tự đính: giữ nguyên tên để người xem tìm được, không tính là ảnh của ca hỏng. */
const MAN_HINH = /^man-[\w-]+\.png$/;

export default class BangThuReporter {
  constructor({ outputDir = 'bang-thu-out' } = {}) {
    this.dir = path.resolve(import.meta.dirname, '..', outputDir);
    this.cases = new Map();
  }

  printsToStdio() {
    return false;
  }

  onTestEnd(test, result) {
    const [, project, file, ...titles] = test.titlePath();
    const key = `${path.basename(file)} :: ${titles.join(' › ')}`;
    // Ghi đè theo lượt: ca chạy lại mà xanh thì tính xanh (test.outcome() là "flaky").
    this.cases.set(`${project} ${key}`, { key, project, test, result });
  }

  onEnd() {
    fs.mkdirSync(this.dir, { recursive: true });
    const shard = process.env.BANG_THU_SHARD ?? 'may';
    let shot = 0;
    const out = [...this.cases.values()].map(({ key, project, test, result }) => {
      const outcome = test.outcome();
      const status = outcome === 'unexpected' ? 'failed' : outcome === 'skipped' ? 'skipped' : 'passed';
      const images = [];
      if (status === 'failed') {
        for (const a of result.attachments) {
          if (!a.contentType.startsWith('image/') || !(a.path || a.body) || MAN_HINH.test(a.name)) continue;
          const name = `${shard}-${++shot}.png`;
          if (a.path) fs.copyFileSync(a.path, path.join(this.dir, name));
          else fs.writeFileSync(path.join(this.dir, name), a.body);
          images.push(name);
        }
      }
      for (const a of result.attachments) {
        if (MAN_HINH.test(a.name) && a.body) fs.writeFileSync(path.join(this.dir, a.name), a.body);
      }
      return { key, project, status, images };
    });
    fs.writeFileSync(path.join(this.dir, `ket-qua-${shard}.json`), JSON.stringify(out));
  }
}
