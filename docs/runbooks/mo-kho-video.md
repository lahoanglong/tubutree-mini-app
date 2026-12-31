# Mở kho video (Cloudflare R2)

Dành cho chủ shop. Làm xong thì quản trị tải video mẹo lên được.

Video nằm ở Cloudflare R2, không nằm trên máy chủ. Chưa làm các bước dưới thì tải video ở quản trị báo "Chưa cấu hình kho video"; phần còn lại của web vẫn chạy.

Tên mục trên màn Cloudflare lấy theo tài liệu Cloudflare ngày 30/12/2026, chưa ai bấm thử trên tài khoản của shop. Riêng nút tạo kho ở bước 1 không có trong tài liệu đã đọc. Màn khác chữ thì tìm mục gần nghĩa nhất.

**Chi phí:** mỗi tháng miễn phí 10 GB lưu trữ, không tính tiền tải ra. Vài trăm video ngắn vẫn trong mức này. Cloudflare có thể đòi thêm thẻ khi bật R2.

## Bước 1. Tạo kho

1. Vào https://dash.cloudflare.com, chọn đúng tài khoản đang giữ tên miền `tubutree.com`.
2. Menu trái chọn **R2 object storage**. Lần đầu thì làm theo màn hình để bật R2.
3. Bấm **Create bucket**. Đặt tên `tubu-video` (chỉ chữ thường, số, dấu `-`; viết hoa hay có dấu cách thì API không khởi động được). Các mục khác để mặc định, loại lưu trữ **Standard**.

## Bước 2. Gắn tên miền `video.tubutree.com`

1. Mở kho `tubu-video`, chọn **Settings**.
2. Ở **Custom Domains**, bấm **Add**, gõ `video.tubutree.com`, bấm **Continue** rồi **Connect Domain**.
3. Chờ trạng thái chuyển từ **Initializing** sang **Active** (vài phút).

Không bật **Public Development URL** (`r2.dev`): địa chỉ đó bị giới hạn tốc độ.

## Bước 3. Cho trang quản trị được tải tệp lên

Vẫn ở **Settings** của kho, mục **CORS Policy**, bấm **Add CORS policy**, tab **JSON**, dán đúng đoạn này rồi **Save**:

```json
[
  {
    "AllowedOrigins": ["https://tubutree.com", "https://app.tubutree.com"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["Content-Type", "Cache-Control"],
    "MaxAgeSeconds": 3600
  }
]
```

Thiếu bước này thì tải video báo lỗi dù khoá đúng.

## Bước 4. Tạo khoá

1. Về **R2 object storage** > **Overview**. Ở khung **Account Details**, bấm **Manage** cạnh **API Tokens**.
2. Chọn **Create Account API token**.
3. Đặt tên `tubu-video-api`. Quyền chọn **Object Read & Write**. Phạm vi chọn **chỉ kho `tubu-video`**.
4. Bấm tạo. Màn hình hiện **Access Key ID** và **Secret Access Key**. **Secret chỉ hiện một lần**: chép ngay vào trình quản lý mật khẩu.
5. Lấy **Account ID**: đó là phần đầu của địa chỉ S3 `https://<Account ID>.r2.cloudflarestorage.com` (thường hiện ngay ở khung **Account Details**).

Không gửi khoá qua Zalo, email hay chat. Không đưa khoá vào git. Lộ khoá thì xoá token ở màn này và tạo token mới.

## Bước 5. Thêm biến vào máy chủ

**Không làm bước này khi đang có một bản chờ lên (đang phát hành).** Lệnh nạp biến bên dưới sẽ đưa luôn bản chờ đó lên, chạy cả thay đổi cơ sở dữ liệu khi chưa sao lưu.

Đăng nhập VPS rồi kiểm trước:

```bash
cd /opt/tubutree
export DC="docker compose -f docker-compose.vietnix.yml"
C=$($DC ps -q api | head -n1)
DANG_CHAY=$(docker inspect -f '{{.Image}}' "$C")
TREN_MAY=$(docker image inspect -f '{{.Id}}' "$(docker inspect -f '{{.Config.Image}}' "$C")")
[ -n "$DANG_CHAY" ] && [ "$DANG_CHAY" = "$TREN_MAY" ] && echo "ĐƯỢC LÀM TIẾP" || echo "DỪNG, báo kỹ thuật"
```

Chỉ làm tiếp khi thấy **ĐƯỢC LÀM TIẾP**. Sau đó sao lưu `.env` (mỗi lần một tên riêng, ghi lại tên in ra) rồi mở ra sửa:

```bash
SAO_LUU=.env.truoc-kho-video-$(date +%Y%m%d-%H%M%S)
cp -p .env "$SAO_LUU" && echo "$SAO_LUU"
nano .env
```

Tìm năm dòng dưới (chưa có thì thêm). Mỗi tên chỉ được có **một** dòng. Không để dấu cách quanh `=`, không thêm dấu nháy:

```
R2_ACCOUNT_ID=<Account ID>
R2_ACCESS_KEY_ID=<Access Key ID>
R2_SECRET_ACCESS_KEY=<Secret Access Key>
R2_BUCKET=tubu-video
VIDEO_PUBLIC_BASE=https://video.tubutree.com
```

`R2_ENDPOINT` để trống hoặc không có.

Kiểm rồi nạp trong một lệnh. Sai định dạng mà nạp thì API không khởi động được, nên phần kiểm đứng trước `&&`: kiểm hỏng thì không nạp.

```bash
$DC run --rm --no-deps -T api node dist/config/check-env.js && bash tools/deploy/doi-ban.sh api
```

Báo lỗi ở biến `R2_...` hoặc `VIDEO_PUBLIC_BASE` thì sửa `.env` và chạy lại cả lệnh trên.

Lệnh này tạo lại API để đọc `.env` mới. Đã bật "cửa" đổi bản thì khách không bị ngắt (cần khoảng 600 MB RAM trống). Chưa bật thì ngắt vài giây, nên chạy giờ vắng.

Kiểm đã nhận đủ (chỉ in tên, không lộ khoá), phải ra đúng 5 dòng:

```bash
$DC exec -T api sh -c 'env | grep -E "^(R2_(ACCOUNT_ID|ACCESS_KEY_ID|SECRET_ACCESS_KEY|BUCKET)|VIDEO_PUBLIC_BASE)=." | cut -d= -f1'
```

Hỏng ngay sau bước này thì quay lại: `cp -p "$SAO_LUU" .env && $DC run --rm --no-deps -T api node dist/config/check-env.js && bash tools/deploy/doi-ban.sh api`. Cách này chỉ trả lại `.env`, không đổi bản đang chạy. Để qua ngày khác thì đừng chép đè cả tệp (mất các thay đổi sau đó), chỉ xoá năm dòng vừa thêm.

## Bước 6. Thêm tên miền vào Zalo (cho Mini App)

Mini App cần `video.tubutree.com` trong danh sách tên miền được Zalo cho phép. Vào https://developers.zalo.me, mở Mini App Tubu Tree (ID `2070857098114207963`), tìm phần cấu hình tên miền được phép và thêm `https://video.tubutree.com`.

Tên và vị trí của mục đó **chưa kiểm được**. Không thấy thì hỏi hỗ trợ Zalo Mini App. Web không cần bước này.

## Bước 7. Tải và đăng video

1. Chuẩn bị tệp: **mp4 (H.264)**, dọc, tối đa 90 giây, tối đa 100 MB. Trang quản trị **không nén lại**, nên giữ mỗi tệp dưới khoảng 25 MB cho khách xem nhanh. Video của chính mình trên YouTube thì tải từ YouTube Studio.
2. Vào `https://tubutree.com/admin/cam-nang` bằng tài khoản ADMIN, chọn tab **Video**.
3. Kéo tệp vào ô tải lên. Xong mỗi tệp sẽ báo "xong, đã tạo bản nháp".
4. Bấm **Sửa** ở từng video: viết tiêu đề, chú thích, gắn 1 đến 3 sản phẩm đang bán. Không gắn thì không đăng được. **Bấm Lưu trước khi quay về danh sách**, nếu không chữ và sản phẩm vừa nhập sẽ mất mà không có lời hỏi. Câu nói chữa bệnh, diệt khuẩn hay hứa tuyệt đối sẽ bị chặn. Nút **Đăng** bị mờ vì có chữ cần cẩn thận thì đọc lại rồi đánh dấu ô "Tôi đã xem các chữ cần cẩn thận này và đồng ý đăng".
5. Chờ ít nhất **5 phút** sau khi tải lên, rồi bấm **Đăng**.

Trang chủ chỉ hiện dải "Video mẹo" khi có **từ 3 video** đã đăng. Sau khi đăng chờ tối đa khoảng 10 phút. Mục tiêu đợt này là 5 video.

## Bước 8. Kiểm

- Mở một video bằng **Xem trên web**: hình và tiếng chạy, thử cả trên iPhone.
- Trang chủ web có dải "Video mẹo" sau video thứ ba.
- Mini App: chỉ kiểm được khi đã làm bước 6.

| Thấy | Xem lại |
|---|---|
| "Chưa cấu hình kho video" | Bước 5: thiếu biến hoặc chưa tạo lại API |
| "Có chút trục trặc, thử lại nhé" khi tải tệp | Bước 3 (CORS), hoặc mạng rớt |
| "Không tải được tệp lên kho video." | Bước 4 (khoá, quyền, đúng kho) |
| Tải xong nhưng không xem được, không có ảnh bìa | Bước 2 (tên miền chưa **Active**), `VIDEO_PUBLIC_BASE` |
| Xem được trên web, không xem được ở Mini App | Bước 6 |

## Nhập nhiều tệp một lần (kỹ thuật)

Lệnh `clips:import` nén lại rồi mới tải lên; vài video thì dùng bước 7 cho đơn giản. Chạy thử (không nén, không tải lên, không ghi DB; chỉ để lại một tệp nhật ký `import-shorts-...log` trong thư mục video) với DB trên máy kỹ thuật, cần có `ffmpeg` và `ffprobe`:

```bash
DATABASE_URL=postgresql://...@localhost:5432/... pnpm --filter @tubutree/api clips:import -- --dir <thư mục> --dry-run
```
