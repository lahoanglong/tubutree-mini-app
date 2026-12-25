// Chọn tệp tĩnh của các bản web trước để ghép vào ảnh web mới. Do giu-tep-ban-truoc.sh chạy trong ảnh web (có node), không gọi tay.
//
//   node gop.mjs <thư mục việc>
//   vào:  moi/{BUILD_ID,static}              bản vừa build
//         cu/<n>/{BUILD_ID,static,static-cac-ban.json}   các ảnh cũ, n nhỏ là mới hơn; ảnh chưa từng ghép thì không có tệp json
//   ra:   them/static/...                    tệp cần thêm (không gồm tệp bản mới đã có)
//         them/static-cac-ban.json           [{id, files}] của bản mới và các bản được giữ, mới nhất trước
//
// Tệp json là thứ khiến bản thứ 4 trở đi tự rơi: ảnh đang chạy chứa cả tệp của các bản trước nó, không ghi tệp nào của bản nào thì
// mỗi lần lên bản lại chép dồn thêm.
import { copyFileSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = process.argv[2];
const keep = Number(process.env.WEB_KEEP_RELEASES);
// Trên máy cùng lúc có tối đa 4 ảnh web (bản mới và 3 thẻ :prev-*), mỗi ảnh mang một phần tệp ghép riêng.
const maxBytes = (Number(process.env.WEB_KEEP_MAX_MB) * 1024 * 1024) / 4;
if (!root || !Number.isInteger(keep) || keep < 1 || !(maxBytes > 0)) throw new Error('tham số sai');

const HASHED = /(^|[/.-])[0-9a-f]{8,}\.[a-z0-9]+$/;
const isSafe = (f) => typeof f === 'string' && HASHED.test(f) && !f.split('/').includes('..') && !f.startsWith('/');
const list = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(dir.length + 1));

function releasesOf(dir) {
  const manifest = join(dir, 'static-cac-ban.json');
  if (existsSync(manifest)) return JSON.parse(readFileSync(manifest, 'utf8'));
  return [{ id: readFileSync(join(dir, 'BUILD_ID'), 'utf8').trim(), files: list(join(dir, 'static')) }];
}

const newId = readFileSync(join(root, 'moi/BUILD_ID'), 'utf8').trim();
const newFiles = list(join(root, 'moi/static'));
if (!newId || newFiles.length === 0) throw new Error('bản mới không có tệp tĩnh');

const kept = [{ id: newId, files: newFiles.filter(isSafe) }];
const have = new Set(newFiles);
let bytes = 0;
let added = 0;
let full = false;

const sources = existsSync(join(root, 'cu')) ? readdirSync(join(root, 'cu')).sort((a, b) => Number(a) - Number(b)) : [];
for (const n of sources) {
  const dir = join(root, 'cu', n);
  let releases;
  try {
    releases = releasesOf(dir);
  } catch (e) {
    console.log(`bỏ qua một ảnh cũ không đọc được: ${e.message}`);
    continue;
  }
  for (const { id, files } of releases) {
    if (full || kept.length > keep || kept.some((r) => r.id === id)) continue;
    const present = files.filter((f) => isSafe(f) && existsSync(join(dir, 'static', f)));
    const extra = present.filter((f) => !have.has(f));
    const size = extra.reduce((sum, f) => sum + statSync(join(dir, 'static', f)).size, 0);
    if (bytes + size > maxBytes) {
      full = true;
      console.log(`chạm trần dung lượng, bỏ bản ${id} và các bản cũ hơn`);
      continue;
    }
    for (const f of extra) {
      const to = join(root, 'them/static', f);
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(join(dir, 'static', f), to, constants.COPYFILE_EXCL);
      have.add(f);
    }
    bytes += size;
    added += extra.length;
    kept.push({ id, files: present });
  }
}

mkdirSync(join(root, 'them/static'), { recursive: true });
writeFileSync(join(root, 'them/static-cac-ban.json'), JSON.stringify(kept));
console.log(`giữ ${kept.length - 1} bản trước, thêm ${added} tệp, ${(bytes / 1024 / 1024).toFixed(1)} MB`);
