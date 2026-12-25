# Khói PROD sau mỗi lần phát hành

Script: `scripts/smoke/prod-smoke.mjs`. **Chỉ đọc**: không đăng nhập, không ghi gì lên PROD. Mọi lời gọi ra mạng ngoài trình duyệt là GET. Trong trình duyệt, mọi yêu cầu không phải GET/HEAD/OPTIONS (POST, PUT, fetch keepalive...) bị chặn ngay tại trình duyệt, không tới máy chủ; script chỉ đếm và nêu chúng. Có thêm hai lớp phòng thủ: trang chạy với `navigator.doNotTrack = '1'` (web tắt analytics và vitals) và `navigator.sendBeacon` không gửi gì, nên lượt khói không để lại sự kiện giả trên PROD; mỗi trang được đưa về `about:blank` trước khi đóng để các yêu cầu bắn lúc `pagehide` vẫn đi qua route chặn ghi (đóng thẳng một trang đang mở làm Playwright bỏ qua route cho chúng). Script không đọc `.env`, không dùng `ZMP_TOKEN`, không chạy `zmp login` hay `zmp deploy`.

## Cách gọi (wave release)

```bash
export PATH="/Users/longla/.local/node/node-v22.23.3-darwin-arm64/bin:$PATH"
cd <worktree hoặc checkout>   # Playwright nằm ở apps/e2e/node_modules, cần pnpm install
/tmp/run-locked-gate.sh node scripts/smoke/prod-smoke.mjs | tee <evidence>/prod-smoke-after.txt
echo "exit=${pipestatus[1]}"   # zsh; bash dùng ${PIPESTATUS[0]}
```

Không đối số = `https://tubutree.com` (web) + `https://api.tubutree.com` (API), hai khổ 360 và 375px. Tuỳ chọn:

| Cờ | Ý nghĩa |
|---|---|
| `--web <url>` | Gốc web (vd bản xem thử). Không có `--api` thì API cùng host với web. |
| `--api <url>` | Gốc API (mặc định `https://api.tubutree.com` khi web là PROD). |
| `--widths 360,375` | Các khổ cần đo, số nguyên 280..1024. |
| `--expect <khoá>=<giá trị>` | So một khoá của `GET /api/config/public`. Khoá cho phép: `emailLoginConfigured`, `seasonalTheme`, `webGuestCheckoutEnabled`. Lặp được. |

`--expect` không đặt thì `emailLoginConfigured` phải là `true` (Email là cách đăng nhập web chính, nên `/dang-nhap` phải có ô Email). Đặt `--expect emailLoginConfigured=false` nếu cố ý tắt.

Mã thoát: `0` mọi mục đạt, `1` có mục đỏ, `2` sai đối số. Cuối cùng in **đúng 6 dòng** tóm tắt (ngữ cảnh, trang, cấu hình, sitemap, ZMP, kết quả); phía trên là từng mục `ĐẠT` / `KHÔNG ĐẠT` / `GHI CHÚ` kèm lý do.

## Kiểm gì

- **Năm trang x từng khổ:** Trang chủ `/`, `/dang-nhap` (phải có `input[type=email]` chạm được; trang xếp Zalo lên đầu thì smoke bấm nút "Dùng email" trước; nút Zalo đang hiện cũng phải chạm được), `/quet-ma`, `/vuon-xanh`, và một trang sản phẩm (trang `/san-pham/<slug>` đầu tiên của sitemap, nên lần nào cũng cùng một trang). Mỗi lượt: HTTP 200, trình duyệt dừng đúng đường dẫn đã mở (chuyển hướng sang trang khác là đỏ), trang không trống (từ 40 ký tự chữ và ít nhất một điều khiển nhìn thấy), **0 lỗi console, 0 lỗi script, 0 request hỏng** (kể cả phản hồi HTTP >= 400), **0 cuộn ngang** (`scrollWidth` <= khung nhìn, đo sau khi kéo xuống đáy). Yêu cầu ghi bị chặn (kể cả khi Chromium báo `ERR_ABORTED` lúc rời trang) được đếm ở `ghi bị chặn`, không tính là request hỏng.
  - Sau khi kéo xuống đáy, smoke chờ mọi yêu cầu đọc đang bay về hết (tối đa 10 giây) rồi mới rời trang, để không tự huỷ ảnh và API trang vừa gọi.
  - `net::ERR_ABORTED` chỉ được bỏ qua ở ba trường hợp: yêu cầu nạp trước của `<Link>` (`?_rsc=`) bị Next huỷ; tệp `/_next/static/` tải lại ra 200; ảnh tải lại ra 200, đúng kiểu ảnh và không rỗng (dòng `ĐẠT` ghi "N ảnh bị huỷ, tải lại được"). Tải lại hỏng, hay API bị huỷ, vẫn đỏ.
- **`GET <api>/api/config/public`:** JSON, `emailLoginConfigured` là boolean, `seasonalTheme` thuộc `none|christmas|tet`. Chú ý: đường đúng là `/api/config/public` ở host API (`api.tubutree.com`); `/api/public-config` không có, và host web không proxy `/api`. Dòng kết quả in kèm `webGuestCheckoutEnabled` để so đầu và cuối wave.
- **`GET <web>/sitemap.xml`:** có `<urlset>`, từ 30 địa chỉ trở lên (PROD hiện 156), cùng gốc với web, có trang chủ và ít nhất một `/san-pham/<slug>`.
- **zmp CLI:** chỉ chạy `zmp --version` để ghi số bản CLI. zmp 4.x **không có lệnh chỉ đọc** nào cho số bản Testing (chỉ có `init, login, start, build, deploy, sync-config, migrate`), nên số bản Testing vẫn phải đọc tay trên trang quản lý Mini App của Zalo. Mục này luôn là `GHI CHÚ`, không bao giờ làm đỏ.

## Dùng trong wave release

1. **Đầu wave:** chạy một lần, lưu `curl -sS https://api.tubutree.com/api/config/public > prod-public-config-start.json` (chỉ đọc). Các cờ cần giữ nguyên (`web.guest_checkout_enabled`, bộ bất biến điểm thưởng, các cờ tốn kém) ghi ở wave; cờ nào không có trong cấu hình công khai thì phải đọc bằng cách khác và nói rõ là KHÔNG đọc được.
2. **Sau deploy API/Web:** chạy script, lưu đầu ra. Đỏ thì dừng, báo, không "thử lại cho xanh" trước khi xem lý do.
3. **Cuối wave:** chạy lại cùng `--expect webGuestCheckoutEnabled=<giá trị đã đọc ở đầu>` (và `--expect seasonalTheme=...` nếu wave không được đổi giao diện mùa), rồi lưu `prod-public-config-end.json` để so diff với bản đầu.
4. Script không thay cho kiểm trên thiết bị thật hay trong Zalo thật; đó vẫn là việc nói rõ "chưa kiểm" trong báo cáo.

## Kiểm script

`pnpm --filter @tubutree/web exec vitest run ./src/lib/smoke/prod-smoke.spec.ts` (qua cổng RAM; viết `./src/...`, không viết `src/...` vì cổng đổi thành `--changed`). Spec chạy Chromium thật với máy chủ cục bộ để chứng minh POST, PUT, `sendBeacon` lúc tải và fetch keepalive lúc rời trang (`pagehide`, `visibilitychange`) đều không tới máy chủ (máy chủ không nhận yêu cầu ghi nào, kể cả sau 1 giây chờ); máy không có Chromium của Playwright thì các ca này tự bỏ qua.
