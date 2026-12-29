// Gửi lượt đều đặn qua Apache trong lúc đổi bản và đếm mã trả về. Dùng: node tai.mjs <url> <giây> <lượt mỗi giây>
// Cứ 5 lượt có 1 POST, cứ 7 lượt có 1 lượt chậm 1,5 giây, để bắt cả yêu cầu đang dở lúc bản cũ bị tắt.
import http from 'node:http';

const [, , url, giay, nhip] = process.argv;
const agent = new http.Agent({ keepAlive: true, maxSockets: 200 });
const kq = [];
const t0 = Date.now();

const gui = (i) =>
  new Promise((xong) => {
    const luc = Date.now() - t0;
    const post = i % 5 === 0;
    const req = http.request(
      url + (i % 7 === 0 ? '/x?tre=1500' : '/x'),
      { agent, method: post ? 'POST' : 'GET', headers: { 'content-type': 'text/plain' } },
      (res) => {
        let than = '';
        res.on('data', (c) => (than += c));
        res.on('end', () => {
          let ban = '';
          try {
            ban = JSON.parse(than).ban;
          } catch {
            ban = '';
          }
          kq.push({ luc, ma: res.statusCode, ban, mat: Date.now() - t0 - luc });
          xong();
        });
      },
    );
    req.on('error', (e) => {
      kq.push({ luc, ma: e.code, ban: '', mat: 0 });
      xong();
    });
    req.end(post ? 'than' : undefined);
  });

const cho = [];
for (let i = 1; Date.now() - t0 < Number(giay) * 1000; i++) {
  cho.push(gui(i));
  await new Promise((r) => setTimeout(r, 1000 / Number(nhip)));
}
await Promise.all(cho);

const dem = {};
for (const x of kq) {
  const k = x.ban ? `${x.ma} ${x.ban}` : String(x.ma);
  dem[k] = (dem[k] ?? 0) + 1;
}
const loi = kq.filter((x) => x.ma !== 200).map((x) => x.luc / 1000);
const mat = kq.map((x) => x.mat).sort((a, b) => a - b);
console.log(
  JSON.stringify({
    tong: kq.length,
    loi: loi.length,
    dem,
    loiTuGiay: loi.length ? Math.min(...loi) : null,
    loiDenGiay: loi.length ? Math.max(...loi) : null,
    p99ms: mat[Math.floor(mat.length * 0.99)],
  }),
);
