# Đấu Giá Nhật – Yahoo! Auctions bằng tiếng Việt

Website "bọc ngoài" [Yahoo! Auctions Japan](https://auctions.yahoo.co.jp/): đọc dữ liệu từ Yahoo, hiển thị toàn bộ ảnh
sản phẩm và tự động dịch tiêu đề, mô tả, danh mục sang tiếng Việt.

> **Cài lên VPS?** Xem [Hướng dẫn triển khai từ đầu](#hướng-dẫn-triển-khai-từ-đầu-vps-ubuntu--docker).

## Tính năng

- **Tìm kiếm** theo từ khóa hoặc danh mục, kèm sắp xếp (đề xuất, sắp kết thúc, mới đăng, giá…), lọc tình trạng
  (mới/cũ), hình thức (đấu giá/mua ngay), khoảng giá, phân trang.
- **Dịch từ khóa**: gõ tiếng Việt/tiếng Anh, bật "Dịch từ khóa sang tiếng Nhật" để tìm bằng tiếng Nhật.
- **Dán link hoặc mã sản phẩm Yahoo** vào ô tìm kiếm để mở thẳng trang sản phẩm.
- **Trang sản phẩm**: thư viện ảnh khổ lớn (ảnh thu nhỏ, xem toàn màn hình, phím ←/→, vuốt trên điện thoại),
  ảnh trong phần mô tả, giá ¥ kèm quy đổi ₫, đếm ngược thời gian, thông tin người bán, vận chuyển.
- **Mô tả 3 chế độ**: bản dịch tiếng Việt, song ngữ, và bản gốc HTML (đã được làm sạch, an toàn).
- Proxy ảnh (`/img`) chỉ cho phép máy chủ ảnh của Yahoo, dùng khi trình duyệt không tải được ảnh trực tiếp.
- Bộ nhớ đệm trong RAM (trang Yahoo 2–5 phút, bản dịch 24 giờ), danh sách "Đã xem gần đây", chỉnh tỷ giá ¥→₫.

## Hướng dẫn triển khai từ đầu (VPS Ubuntu + Docker)

Phần này đi từ một VPS Ubuntu mới tinh đến khi website chạy được qua tên miền có HTTPS. Nếu chưa có tên miền, bạn
vẫn dùng được bằng địa chỉ IP: chỉ cần bỏ qua bước 5 và làm theo nhánh "Chạy bằng IP" ở bước 7.

**Mục lục:** [1. Chuẩn bị](#1-chuẩn-bị) · [2. Đăng nhập VPS](#2-đăng-nhập-vps) ·
[3. Cập nhật hệ thống](#3-cập-nhật-hệ-thống-và-cài-công-cụ-cơ-bản) · [4. Tường lửa](#4-mở-tường-lửa) ·
[5. Tên miền](#5-trỏ-tên-miền-về-vps-nếu-có) · [6. Tải mã nguồn](#6-tải-mã-nguồn) ·
[7. Cài đặt](#7-cài-đặt-và-chạy) · [8. Kiểm tra](#8-kiểm-tra) · [9. Key dịch](#9-cấu-hình-dịch-ổn-định-khuyên-làm) ·
[10. Vận hành](#10-vận-hành-hằng-ngày) · [11. Sự cố](#11-xử-lý-sự-cố-thường-gặp)

### 1. Chuẩn bị

| Thứ cần có | Ghi chú |
| --- | --- |
| VPS Ubuntu 22.04 hoặc 24.04 | Tối thiểu 1 CPU, 1 GB RAM, 10 GB ổ đĩa là đủ. |
| Vị trí VPS | Nên chọn **châu Á** (Nhật, Singapore, Việt Nam…). Yahoo Japan **chặn truy cập từ châu Âu (EU/EEA) và Anh**, nên VPS đặt ở đó sẽ không lấy được dữ liệu. |
| Quyền root hoặc user có `sudo` | Nhà cung cấp VPS gửi kèm IP và mật khẩu/khóa SSH. |
| Tên miền (tùy chọn) | Cần nếu muốn có HTTPS, ví dụ `yahoo.tenmien.com`. |
| Key dịch (tùy chọn, nên có) | Google Cloud Translation, xem bước 9. |

Trong hướng dẫn dưới đây, thay `IP-VPS` bằng địa chỉ IP thật của VPS và `yahoo.tenmien.com` bằng tên miền của bạn.

### 2. Đăng nhập VPS

Trên máy tính của bạn (Windows dùng PowerShell hoặc Windows Terminal; macOS/Linux dùng Terminal):

```bash
ssh root@IP-VPS
```

Nếu nhà cung cấp cấp user khác (ví dụ `ubuntu`), dùng `ssh ubuntu@IP-VPS`. Mọi lệnh bên dưới chạy **trên VPS**.

### 3. Cập nhật hệ thống và cài công cụ cơ bản

```bash
sudo apt update && sudo apt upgrade -y
```

```bash
sudo apt install -y git curl ca-certificates
```

Đặt múi giờ (tùy chọn, để log hiển thị giờ Việt Nam):

```bash
sudo timedatectl set-timezone Asia/Ho_Chi_Minh
```

### 4. Mở tường lửa

Nếu VPS dùng `ufw` (mặc định trên nhiều VPS Ubuntu). **Luôn mở SSH trước** để không tự khóa mình ra ngoài:

```bash
sudo ufw allow OpenSSH
```

Dùng tên miền + HTTPS thì mở cổng 80 và 443:

```bash
sudo ufw allow 80,443/tcp
```

Chỉ dùng IP (không có tên miền) thì mở cổng 3000:

```bash
sudo ufw allow 3000/tcp
```

Bật tường lửa (nếu chưa bật) và kiểm tra:

```bash
sudo ufw enable
```

```bash
sudo ufw status
```

> Một số nhà cung cấp (AWS, Google Cloud, Oracle, Vultr, DigitalOcean…) còn có **tường lửa riêng trên trang quản
> trị** (Security Group / Firewall). Hãy mở cùng các cổng đó ở đấy nữa.

### 5. Trỏ tên miền về VPS (nếu có)

Vào trang quản lý DNS của nơi bạn mua tên miền (hoặc Cloudflare), tạo bản ghi:

| Loại | Tên (Host) | Giá trị | TTL |
| --- | --- | --- | --- |
| `A` | `yahoo` (hoặc `@` nếu dùng tên miền chính) | `IP-VPS` | Tự động |

Nếu dùng Cloudflare: để **DNS only (đám mây xám)** trong lần cài đầu để Caddy lấy được chứng chỉ HTTPS; sau đó có
thể bật proxy (đám mây cam) và đặt SSL/TLS ở chế độ **Full (strict)**.

Kiểm tra tên miền đã trỏ đúng chưa (kết quả phải là IP của VPS; có thể mất vài phút đến vài giờ):

```bash
getent hosts yahoo.tenmien.com
```

### 6. Tải mã nguồn

```bash
cd /opt
```

```bash
sudo git clone https://github.com/dzone-source/yahoo-auction.git
```

```bash
cd /opt/yahoo-auction
```

### 7. Cài đặt và chạy

Script `deploy/install.sh` sẽ tự cài Docker (nếu chưa có), tạo file cấu hình `.env`, build image và chạy container.
Container tự khởi động lại khi VPS reboot.

**Có tên miền (HTTPS tự động bằng Caddy + Let's Encrypt):**

```bash
sudo DOMAIN=yahoo.tenmien.com bash deploy/install.sh
```

**Chạy bằng IP (không có tên miền):**

```bash
sudo bash deploy/install.sh
```

Lần đầu mất khoảng 1–3 phút (tải Docker và build image). Khi xong, script in ra địa chỉ truy cập.

<details>
<summary>Muốn tự làm từng bước thay vì dùng script?</summary>

Cài Docker bằng script chính thức:

```bash
curl -fsSL https://get.docker.com | sudo sh
```

Tạo file cấu hình rồi sửa (xem bảng [Cấu hình](#cấu-hình-biến-môi-trường)):

```bash
sudo cp .env.example .env
```

```bash
sudo nano .env
```

- Chạy bằng IP: đặt `APP_BIND=0.0.0.0`, rồi chạy:

  ```bash
  sudo docker compose up -d --build
  ```

- Có tên miền: điền `DOMAIN=yahoo.tenmien.com`, giữ `APP_BIND=127.0.0.1`, rồi chạy:

  ```bash
  sudo docker compose --profile https up -d --build
  ```

</details>

### 8. Kiểm tra

Trạng thái container (cột STATUS phải là `Up … (healthy)` sau khoảng 30 giây):

```bash
sudo docker compose ps
```

Ứng dụng trả lời bên trong VPS:

```bash
curl http://127.0.0.1:3000/healthz
```

Kết quả đúng là `{"ok":true}`. Sau đó mở trình duyệt:

- Có tên miền: `https://yahoo.tenmien.com`
- Chạy bằng IP: `http://IP-VPS:3000`

Thử tìm một từ khóa (ví dụ `ポケモンカード`) và mở một sản phẩm để chắc chắn VPS lấy được dữ liệu từ Yahoo.

### 9. Cấu hình dịch ổn định (khuyên làm)

Không có key, website dùng Google Dịch miễn phí. Cách này **thường bị Google chặn trên IP của VPS**, khi đó tiêu đề
và mô tả sẽ hiện nguyên tiếng Nhật. Để dịch ổn định, hãy dùng **Google Cloud Translation API**:

1. Vào <https://console.cloud.google.com/>, đăng nhập và tạo một Project mới.
2. Bật thanh toán (Billing) cho project. Google có hạn mức miễn phí hằng tháng cho Translation; xem mức hiện tại
   trên trang giá của Google Cloud Translation.
3. Vào **APIs & Services → Library**, tìm **Cloud Translation API** và bấm **Enable**.
4. Vào **APIs & Services → Credentials → Create credentials → API key**, sao chép key.
5. (Nên làm) Bấm vào key vừa tạo → **API restrictions → Restrict key** → chọn **Cloud Translation API**. Có thể
   thêm **IP addresses** = IP của VPS để key chỉ dùng được từ VPS.
6. Trên VPS, mở file cấu hình:

   ```bash
   sudo nano /opt/yahoo-auction/.env
   ```

   Điền key vào dòng `GOOGLE_API_KEY=` (ví dụ `GOOGLE_API_KEY=AIza...`), lưu bằng `Ctrl+O`, `Enter`, thoát `Ctrl+X`.

7. Áp dụng cấu hình mới:

   ```bash
   cd /opt/yahoo-auction && sudo docker compose up -d
   ```

Kiểm tra dịch vụ dịch đang dùng (phải có `"googlecloud"` đứng trước `"google"`):

```bash
curl http://127.0.0.1:3000/api/config
```

Ngoài ra có thể dùng `DEEPL_API_KEY` (DeepL, kiểm tra trước xem gói của bạn có hỗ trợ tiếng Việt không) hoặc
`LIBRETRANSLATE_URL` (máy chủ LibreTranslate tự cài). Key chỉ nằm trong file `.env` trên VPS, không bị đẩy lên git.

### 10. Vận hành hằng ngày

Chạy các lệnh trong thư mục `/opt/yahoo-auction`:

| Việc | Lệnh |
| --- | --- |
| Xem log ứng dụng | `sudo docker compose logs -f app` |
| Xem log HTTPS (Caddy) | `sudo docker compose --profile https logs -f caddy` |
| Áp dụng thay đổi trong `.env` | `sudo docker compose up -d` (có tên miền thì thêm `--profile https`) |
| Khởi động lại | `sudo docker compose restart` |
| Dừng hẳn | `sudo docker compose --profile https down` |
| Cập nhật phiên bản mới | `sudo git pull && sudo bash deploy/install.sh` |
| Xem tài nguyên đang dùng | `sudo docker stats --no-stream` |

Website không có cơ sở dữ liệu (chỉ có bộ nhớ đệm trong RAM), nên **không cần sao lưu dữ liệu**. Chỉ cần giữ lại
file `.env` nếu bạn đã điền key. Chứng chỉ HTTPS được Caddy lưu trong Docker volume và tự gia hạn.

**Đổi cổng:** sửa `APP_PORT=` trong `.env` (ví dụ `8080`), mở cổng đó ở tường lửa, rồi `sudo docker compose up -d`.

**Chuyển từ IP sang tên miền về sau:** trỏ tên miền (bước 5), mở cổng 80/443 (bước 4), rồi chạy:

```bash
sudo sed -i 's/^APP_BIND=.*/APP_BIND=127.0.0.1/' .env
```

```bash
sudo DOMAIN=yahoo.tenmien.com bash deploy/install.sh
```

Sau đó có thể đóng cổng 3000: `sudo ufw delete allow 3000/tcp`.

### 11. Xử lý sự cố thường gặp

| Hiện tượng | Nguyên nhân và cách xử lý |
| --- | --- |
| Trình duyệt không mở được `http://IP-VPS:3000` | Kiểm tra `sudo docker compose ps`; kiểm tra tường lửa ufw **và** tường lửa trên trang quản trị VPS đã mở cổng 3000; trong `.env` phải là `APP_BIND=0.0.0.0`. |
| Tên miền không lên HTTPS | Tên miền chưa trỏ đúng IP (`getent hosts yahoo.tenmien.com`), cổng 80/443 chưa mở, hoặc Cloudflare đang bật proxy ở lần cài đầu. Xem log: `sudo docker compose --profile https logs caddy`. Sửa xong chạy lại bước 7. |
| `port is already allocated` khi chạy | Cổng 80/443 đang bị Nginx/Apache chiếm (`sudo ss -ltnp \| grep -E ':80\|:443'`). Tắt dịch vụ đó (`sudo systemctl disable --now nginx`) hoặc dùng Nginx làm proxy tới `127.0.0.1:3000` thay cho Caddy. |
| Trang báo "Không kết nối được tới Yahoo" hoặc "Yahoo trả về lỗi HTTP 403" | VPS đặt ở châu Âu/Anh bị Yahoo chặn, hoặc IP bị Yahoo hạn chế. Thử `curl -sI https://auctions.yahoo.co.jp/` trên VPS; nếu không được thì cần VPS ở khu vực khác. |
| Tiêu đề/mô tả không được dịch, hiện thông báo "Google tạm chặn…" | Làm bước 9 (dùng key Google Cloud). |
| Build lỗi khi `npm ci` | VPS không ra được Internet hoặc thiếu RAM. Kiểm tra `curl -I https://registry.npmjs.org/`; VPS 512 MB RAM nên tạo thêm swap. |
| Muốn xem lỗi chi tiết | `sudo docker compose logs --tail 200 app` |

## Chạy không dùng Docker

Cần Node.js 20 trở lên.

```bash
npm install
```

```bash
npm start
```

Mở http://127.0.0.1:3000. Để mở cho máy khác trong mạng LAN truy cập: `HOST=0.0.0.0 npm start`.

Chạy test (không cần mạng, dùng dữ liệu mẫu trong `test/fixtures`):

```bash
npm test
```

## Cấu hình (biến môi trường)

| Biến | Ý nghĩa |
| --- | --- |
| `PORT`, `HOST` | Cổng và địa chỉ lắng nghe (mặc định `3000`, `127.0.0.1`). |
| `JPY_VND_RATE` | Tỷ giá mặc định 1 ¥ = ? ₫ (mặc định `170`; người dùng có thể đổi trong Cài đặt). |
| `TRANSLATE_PROVIDERS` | Thứ tự thử các dịch vụ dịch, mặc định `deepl,googlecloud,libre,google`. Dịch vụ thiếu key sẽ bị bỏ qua. |
| `DEEPL_API_KEY` | Key DeepL (key kết thúc bằng `:fx` sẽ dùng gói Free). |
| `GOOGLE_API_KEY` | Key Google Cloud Translation API (v2). |
| `LIBRETRANSLATE_URL`, `LIBRETRANSLATE_API_KEY` | Máy chủ LibreTranslate (tự cài hoặc thuê). |

### Về dịch tự động

Mặc định (không cần key) website dùng endpoint công khai miễn phí của Google Translate. Endpoint này **không chính
thức**: Google có thể tạm chặn khi có nhiều yêu cầu, đặc biệt từ IP của máy chủ thuê (VPS/cloud). Khi đó trang vẫn
hiển thị bản gốc tiếng Nhật, kèm nút "Thử dịch lại" và liên kết mở bằng Google Dịch.

Để chạy ổn định (nhất là khi đưa lên máy chủ), nên đặt `GOOGLE_API_KEY` (Google Cloud Translation) hoặc
`DEEPL_API_KEY`, ví dụ:

```bash
GOOGLE_API_KEY=xxxx npm start
```

### Chạy sau proxy HTTP

Nếu máy cần đi qua proxy (`HTTPS_PROXY`), bật hỗ trợ proxy của Node:

```bash
NODE_USE_ENV_PROXY=1 npm start
```

## Cấu trúc

```
src/server.js     Express: API /api/search, /api/item/:id, /api/translate, proxy ảnh /img, phục vụ giao diện
src/yahoo.js      Tải trang Yahoo, đọc JSON __NEXT_DATA__, chuẩn hóa dữ liệu, làm sạch HTML mô tả
src/translate.js  Dịch nhiều nhà cung cấp, gộp yêu cầu, chia nhỏ văn bản dài, bộ nhớ đệm
src/cache.js      Bộ nhớ đệm TTL trong RAM
public/           Giao diện một trang (HTML/CSS/JS thuần, không cần build)
test/             Test bằng node:test với dữ liệu mẫu
```

Yahoo hiện dựng trang bằng Next.js, nên dữ liệu được đọc từ thẻ `<script id="__NEXT_DATA__">` thay vì bóc tách
HTML. Nếu Yahoo đổi đường dẫn bên trong JSON, mã có cơ chế dò tìm dự phòng. Nếu cấu trúc thay đổi hoàn toàn, API sẽ
trả về thông báo lỗi rõ ràng.

## Lưu ý

Dữ liệu và hình ảnh thuộc về Yahoo! Auctions và người bán. Hãy dùng ở mức hợp lý (website đã có bộ nhớ đệm để hạn
chế số lần gọi tới Yahoo) và tuân thủ điều khoản sử dụng của Yahoo. Bản dịch tự động chỉ mang tính tham khảo: hãy
kiểm tra bản gốc trước khi đặt giá. Website này chỉ để xem; đấu giá và thanh toán vẫn thực hiện trên Yahoo (hoặc qua
dịch vụ mua hộ).
