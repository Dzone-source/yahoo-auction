# Đấu Giá Nhật – Yahoo! Auctions bằng tiếng Việt

Website "bọc ngoài" [Yahoo! Auctions Japan](https://auctions.yahoo.co.jp/): đọc dữ liệu từ Yahoo, hiển thị toàn bộ ảnh
sản phẩm và tự động dịch tiêu đề, mô tả, danh mục sang tiếng Việt.

> **Cài lên VPS?** Xem [Hướng dẫn triển khai từ đầu](#hướng-dẫn-triển-khai-từ-đầu-vps-ubuntu--docker).

## Tính năng

- **Tìm kiếm** theo từ khóa hoặc danh mục, kèm sắp xếp (đề xuất, sắp kết thúc, mới đăng, giá…), lọc tình trạng
  (mới/cũ), hình thức (đấu giá/mua ngay), khoảng giá, phân trang.
- **Dịch từ khóa**: gõ tiếng Việt/tiếng Anh, bật "Dịch từ khóa sang tiếng Nhật": trình duyệt của khách dịch bằng Google Dịch rồi mới gửi từ khóa tiếng Nhật lên web để tìm.
- **Dán link hoặc mã sản phẩm Yahoo** vào ô tìm kiếm để mở thẳng trang sản phẩm.
- **Trang sản phẩm**: thư viện ảnh khổ lớn (ảnh thu nhỏ, xem toàn màn hình, phím ←/→, vuốt trên điện thoại),
  ảnh trong phần mô tả, giá ¥ kèm quy đổi ₫, đếm ngược thời gian, thông tin người bán, vận chuyển.
- **Mô tả 3 chế độ**: bản dịch tiếng Việt, song ngữ, và bản gốc HTML (đã được làm sạch, an toàn).
- Proxy ảnh (`/img`) chỉ cho phép máy chủ ảnh của Yahoo, dùng khi trình duyệt không tải được ảnh trực tiếp.
- Bộ nhớ đệm trong RAM (trang Yahoo 2–5 phút, bản dịch 24 giờ), danh sách "Đã xem gần đây".
- **Tài khoản người dùng**: đăng ký, đăng nhập, đổi tên và mật khẩu (`/register`, `/login`, `/account`).
- **Đặt giá hộ & ví tiền cọc**: khách nạp tiền vào ví (quản trị viên xác nhận), gửi giá tối đa cho một sản phẩm;
  mỗi đơn giữ cọc (mặc định 200.000 ₫). Quản trị viên đặt giá trên Yahoo bằng tài khoản của mình và cập nhật kết
  quả: không thắng thì hoàn cọc, thắng mà khách không thanh toán thì mất cọc. Khách theo dõi ở `/orders`.
- **Trang quản trị `/admin`**:
  - **Tỷ giá Yên → VNĐ**: cập nhật cho toàn website, xem trước số tiền quy đổi, lịch sử thay đổi (ai đổi, lúc nào).
  - **Người dùng**: tìm kiếm, lọc, thêm, sửa tên/email, cấp hoặc gỡ quyền quản trị, khóa/mở khóa (khóa là đăng xuất
    ngay), đặt lại mật khẩu, xóa. Không thể tự khóa/xóa chính mình và luôn phải còn ít nhất một quản trị viên.
  - **Cài đặt**: bật/tắt cho đăng ký tài khoản mới, bắt buộc đăng nhập mới được xem.
- Dữ liệu lưu trong **MariaDB**. Mật khẩu được băm bằng scrypt; phiên đăng nhập dùng cookie HttpOnly; có chống CSRF và
  giới hạn số lần đăng nhập sai.

## Hướng dẫn triển khai từ đầu (VPS Ubuntu + Docker)

Phần này đi từ một VPS Ubuntu mới tinh đến khi website chạy được qua tên miền có HTTPS. Nếu chưa có tên miền, bạn
vẫn dùng được bằng địa chỉ IP: chỉ cần bỏ qua bước 5 và làm theo nhánh "Chạy bằng IP" ở bước 7.

**Mục lục:** [1. Chuẩn bị](#1-chuẩn-bị) · [2. Đăng nhập VPS](#2-đăng-nhập-vps) ·
[3. Cập nhật hệ thống](#3-cập-nhật-hệ-thống-và-cài-công-cụ-cơ-bản) · [4. Tường lửa](#4-mở-tường-lửa) ·
[5. Tên miền](#5-trỏ-tên-miền-về-vps-nếu-có) · [6. Tải mã nguồn](#6-tải-mã-nguồn) ·
[7. Cài đặt](#7-cài-đặt-và-chạy) · [8. Kiểm tra](#8-kiểm-tra) · [9. Dịch tiếng Việt](#9-dịch-tiếng-việt-không-cần-cấu-hình) ·
[10. Trang quản trị](#10-đăng-nhập-trang-quản-trị) · [11. Vận hành & sao lưu](#11-vận-hành-hằng-ngày) ·
[12. Cập nhật từ GitHub](#12-cập-nhật-khi-có-code-mới-trên-github) · [13. Sự cố](#13-xử-lý-sự-cố-thường-gặp)

### 1. Chuẩn bị

| Thứ cần có | Ghi chú |
| --- | --- |
| VPS Ubuntu 22.04 hoặc 24.04 | Tối thiểu 1 CPU, 1 GB RAM, 15 GB ổ đĩa. Dùng **tự động đặt giá** thì nên có **2 GB RAM** (trình duyệt Chromium chạy nền). |
| Vị trí VPS | Nên chọn **Nhật Bản (Tokyo)**. Yahoo Japan **chặn truy cập từ châu Âu (EU/EEA) và Anh**; với tự động đặt giá, Yahoo đánh dấu truy cập từ nước ngoài và có thể không cho đặt giá. |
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

Script `deploy/install.sh` sẽ:

- cài Docker (nếu chưa có);
- tạo file cấu hình `.env` và **tự sinh mật khẩu ngẫu nhiên** cho MariaDB và tài khoản quản trị;
- build image, chạy 2 container: `yahoo-auction-db` (MariaDB) và `yahoo-auction-vi` (website), thêm Caddy nếu có
  tên miền. Các container tự khởi động lại khi VPS reboot.

Thay `ban@email.com` bằng email bạn muốn dùng để đăng nhập trang quản trị.

**Có tên miền (HTTPS tự động bằng Caddy + Let's Encrypt):**

```bash
sudo DOMAIN=yahoo.tenmien.com ADMIN_EMAIL=ban@email.com bash deploy/install.sh
```

**Chạy bằng IP (không có tên miền):**

```bash
sudo ADMIN_EMAIL=ban@email.com bash deploy/install.sh
```

Lần đầu mất khoảng 2–4 phút (tải Docker, MariaDB và build image). Khi xong, script in ra:

```
Xong! Website:   https://yahoo.tenmien.com
      Quản trị:  https://yahoo.tenmien.com/admin
      Email quản trị: ban@email.com
      Mật khẩu quản trị (mới tạo, hãy lưu lại): xxxxxxxxxxxxxxxx
```

**Hãy lưu lại mật khẩu quản trị.** Nó cũng nằm trong dòng `ADMIN_PASSWORD=` của file `/opt/yahoo-auction/.env`
(file này chỉ root đọc được).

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

Bắt buộc điền `DB_PASSWORD`, `DB_ROOT_PASSWORD` (mật khẩu dài, ngẫu nhiên), `ADMIN_EMAIL`, `ADMIN_PASSWORD`.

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

Trạng thái container (cả `yahoo-auction-db` và `yahoo-auction-vi` phải là `Up … (healthy)` sau khoảng 1 phút):

```bash
sudo docker compose ps
```

Ứng dụng trả lời bên trong VPS:

```bash
curl http://127.0.0.1:3000/healthz
```

Kết quả đúng là `{"ok":true}` (nghĩa là website chạy và kết nối được MariaDB). Sau đó mở trình duyệt:

- Có tên miền: `https://yahoo.tenmien.com`
- Chạy bằng IP: `http://IP-VPS:3000`

Thử tìm một từ khóa (ví dụ `ポケモンカード`) và mở một sản phẩm để chắc chắn VPS lấy được dữ liệu từ Yahoo.

### 9. Dịch tiếng Việt (không cần cấu hình)

Website dịch bằng **Google Dịch chạy trên trình duyệt của khách**, nên không bị Google chặn như khi máy chủ (VPS) tự
gọi Google:

- **Nút nổi "Dịch trang"** ở góc dưới bên phải. Bật thì mọi chữ tiếng Nhật trên trang (tiêu đề, danh mục, thông tin
  sản phẩm, mô tả…) được dịch sang tiếng Việt; bấm **"Bản gốc"** để xem lại tiếng Nhật. Lựa chọn được nhớ trên trình
  duyệt của khách (mặc định bật). Bản dịch được lưu tạm trên trình duyệt nên mở lại trang không phải dịch lại.
- Nếu Google từ chối (khách mạng yếu hoặc gửi quá nhiều), nút chuyển màu cam **"Dịch lỗi – thử lại"**; trang vẫn
  hiện bản gốc.
- Ô **"Dịch từ khóa sang tiếng Nhật"** cạnh ô tìm kiếm: trình duyệt của khách dịch từ khóa bằng Google Dịch rồi mới gửi lên web; trang kết quả có ô để sửa lại từ khóa tiếng Nhật.

**Không bắt buộc:** máy chủ vẫn dùng dịch vụ dịch riêng cho hai việc nhỏ: dự phòng khi trình duyệt không dịch được từ
khóa, và lưu tên tiếng Việt của sản phẩm trong đơn đặt giá. Muốn hai việc này luôn chạy được thì cấu hình **Google
Cloud Translation API**:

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

### 10. Đăng nhập trang quản trị

1. Mở `https://yahoo.tenmien.com/admin` (hoặc `http://IP-VPS:3000/admin`).
2. Đăng nhập bằng email và mật khẩu quản trị in ra ở bước 7.
3. Vào **Tài khoản** (bấm tên của bạn ở góc phải) → **Đổi mật khẩu** sang mật khẩu riêng của bạn.
   Sau khi đổi, dòng `ADMIN_PASSWORD` trong `.env` không còn đúng nữa; điều đó không sao vì ứng dụng chỉ dùng nó để
   tạo tài khoản quản trị lần đầu.
4. Mục **Tỷ giá**: nhập số ₫ cho 1 ¥ (ví dụ `172.5`) → **Lưu tỷ giá**. Mọi người dùng thấy tỷ giá mới trong khoảng
   15 giây.
5. Mục **Người dùng**: quản lý tài khoản. Muốn thêm quản trị viên khác: **Sửa** người đó → Vai trò = Quản trị viên.
6. Mục **Cài đặt**: tắt "Cho phép đăng ký" nếu chỉ muốn tự tạo tài khoản; bật "Yêu cầu đăng nhập để xem" nếu website
   chỉ dành cho thành viên.

#### Quy trình đặt giá hộ

Website **không** tự đăng nhập hay tự đặt giá trên Yahoo (điều khoản của Yahoo cấm truy cập tự động; tài khoản
có thể bị khóa giữa chừng). Bạn đặt giá bằng tài khoản Yahoo của mình, dùng chức năng **đặt giá tự động (自動入札)**
có sẵn của Yahoo: nhập giá tối đa của khách, Yahoo tự nâng giá dần đến khi kết thúc.

1. **Cài đặt** (mục Cài đặt → Đặt giá hộ & tiền cọc): tiền cọc mỗi đơn, số dư tối thiểu (mặc định đều 200.000 ₫),
   phí đặt hộ (% và/hoặc số tiền cố định), hướng dẫn nạp tiền (số tài khoản ngân hàng) hiện cho khách.
2. **Nạp tiền cho khách**: khách chuyển khoản theo hướng dẫn → mục **Người dùng** → **Ví** → Nạp tiền (+). Trừ tiền
   dùng cùng hộp thoại (−). Mọi thay đổi đều ghi lịch sử, khách xem được trong Tài khoản → Ví tiền cọc.
3. **Khách đặt giá** trên trang sản phẩm: nhập giá tối đa (¥), xem ước tính tiền hàng + phí. Cần số dư ≥ mức tối
   thiểu; hệ thống giữ tiền cọc ngay. Khách có thể nâng giá, hoặc hủy khi đơn còn "Chờ đặt giá" (hoàn cọc).
4. **Xử lý đơn** (mục **Đơn đặt giá**, sắp theo thời gian sắp kết thúc, kèm giá hiện tại trên Yahoo):

   | Trạng thái | Việc cần làm | Nút |
   | --- | --- | --- |
   | Chờ đặt giá | Bấm "Mở Yahoo để đặt giá", đặt giá tối đa của khách trên Yahoo | **✓ Đã đặt giá trên Yahoo** hoặc **Từ chối** (hoàn cọc) |
   | Đã đặt trên Yahoo | Chờ phiên kết thúc | **🏆 Thắng** (nhập giá thắng) / **Không thắng** (hoàn cọc) |
   | Thắng – chờ thanh toán | Thu tiền khách (tổng – cọc) | **Đã thanh toán – Hoàn tất** (trừ cọc vào tiền hàng hoặc hoàn cọc về ví) / **Không thanh toán – Mất cọc** |

   Nếu khách nâng giá sau khi bạn đã đặt, đơn quay về "Chờ đặt giá" để bạn cập nhật giá mới trên Yahoo.

#### Nạp tiền (VietQR) và hóa đơn

- **Phí ship nội địa Nhật (tới kho Osaka):** trang sản phẩm lấy phí ship từ người bán tới **Osaka** (đổi tỉnh ở
  Cài đặt → "Tỉnh nhận hàng tại Nhật") bằng chính API mà trang Yahoo dùng, hiện "Ship tới Osaka" và **"Giá + ship"**
  (¥ và ₫). Khung đặt giá và hóa đơn cộng luôn phí ship (phí đặt hộ % chỉ tính trên tiền hàng). Trường hợp người bán
  báo phí sau khi kết thúc ("báo sau") hoặc trả khi nhận, hệ thống ghi rõ; admin nhập phí ship thực tế khi bấm
  "Thắng". Trên trang tìm kiếm, phí ship chỉ là ước tính (`~` = phí tính cho Tokyo).
- **Khách nạp tiền:** Tài khoản → **+ Nạp tiền** → chọn số tiền → hiện **mã VietQR** (ảnh tạo bởi img.vietqr.io) của tài khoản nhận tiền
  (mặc định Vietcombank 1026126306 – VU VIET DUNG), **nội dung chuyển khoản là mã khách hàng (ID)**. Quét bằng app
  ngân hàng, chuyển xong bấm **Tôi đã chuyển khoản** → tạo yêu cầu chờ duyệt.
- **Admin duyệt** (mục **Nạp tiền & hóa đơn → Yêu cầu nạp tiền**): đối chiếu sao kê theo nội dung (mã khách) và số
  tiền → **Duyệt & cộng tiền** (sửa được số tiền thực nhận) hoặc **Từ chối** (ghi lý do, khách thấy).
- **Hóa đơn** (mục **Nạp tiền & hóa đơn → Hóa đơn**): các đơn đã thắng, gồm tiền hàng + phí đặt hộ + phụ phí (nhập khi
  bấm "Thắng", ví dụ ship nội địa Nhật) − tiền cọc. Thu bằng **Thu từ ví** (trừ số dư khách) hoặc **Đã nhận chuyển
  khoản**; khách không trả thì **Không thanh toán – Mất cọc**. Khách cũng tự bấm **Thanh toán bằng số dư** ở trang
  Đơn đấu giá. Nếu tổng hóa đơn nhỏ hơn tiền cọc, phần cọc dư được hoàn về ví.
- Đổi tài khoản nhận tiền, tiền tố nội dung (ví dụ `DGN` → nội dung `DGN15`) và số tiền nạp tối thiểu ở **Cài đặt →
  Tài khoản nhận tiền nạp (VietQR)**.

#### Tự động đặt giá khi duyệt đơn

Khi có nhiều đơn, máy chủ có thể tự đặt giá trên Yahoo bằng tài khoản Yahoo của bạn: mở trình duyệt Chromium chạy
nền, vào trang sản phẩm, bấm 入札する, nhập giá tối đa của khách và xác nhận, giống thao tác tay.

> **Rủi ro:** tự động hóa có thể vi phạm điều khoản của Yahoo. Yahoo có thể yêu cầu xác minh (SMS/CAPTCHA) hoặc khóa
> tài khoản. Hệ thống **không** lách các bước xác minh này: gặp là dừng và báo để bạn làm tay. Hãy theo dõi kết quả.

1. **Kết nối tài khoản Yahoo bằng tiện ích Chrome** (mục **Tài khoản Yahoo** trong `/admin`):
   - Bấm **⬇️ Tải tiện ích Chrome (.zip)**, giải nén; mở `chrome://extensions`, bật **Chế độ dành cho nhà phát triển** →
     **Tải tiện ích đã giải nén** → chọn thư mục `omise-yahoo-connect` (chỉ làm một lần). Tiện ích được gắn sẵn địa chỉ
     website, chỉ có quyền đọc cookie `yahoo.co.jp` và chỉ gửi về website này.
   - Đăng nhập auctions.yahoo.co.jp trên Chrome đó (tích ログインしたままにする).
   - Trong admin bấm **🔗 Tạo mã kết nối** (tài khoản mới) hoặc **🔗 Cập nhật đăng nhập** (tài khoản có sẵn), dán mã
     (dùng một lần, hết hạn 10 phút) vào tiện ích, bấm **Gửi**. Máy chủ mã hóa cookie bằng `SECRET_KEY`, kiểm tra đăng
     nhập và trang admin tự cập nhật. Website không thấy mật khẩu.
   - Cách khác (mục "Cách khác"): dán cookie xuất bằng Cookie-Editor, hoặc trình duyệt từ xa (Yahoo có thể chặn đăng
     nhập từ máy chủ).
2. Bấm **Kiểm tra đăng nhập**. Có ảnh chụp để xem trang Yahoo máy chủ thấy được.
3. Bật **"Bật tự đặt giá khi duyệt đơn"**. **Chế độ thử** được bật sẵn: hệ thống chỉ đi tới bước xác nhận cuối rồi
   dừng, **không đặt thật**.
4. Ở mục **Đơn đặt giá**, bấm **⚡ Tự đặt giá** cho một đơn (hoặc **⚡ Tự đặt giá N đơn đang chờ**). Xem dòng kết quả
   và bấm **Xem ảnh chụp**: phải thấy hộp thoại Yahoo với đúng giá tối đa của khách.
5. Khi đã chắc chắn, tắt **Chế độ thử**. Từ đó, duyệt đơn là hệ thống đặt giá thật; thành công thì đơn tự chuyển
   "Đã đặt giá".

Kết quả của mỗi lần tự đặt giá:

| Kết quả | Ý nghĩa | Việc cần làm |
| --- | --- | --- |
| ✓ Thành công | Yahoo xác nhận đã nhận giá | Không cần làm gì, đơn đã "Đã đặt giá" |
| ✗ Thất bại | Chưa đặt được (giá đã vượt, phiên kết thúc, Yahoo báo lỗi, cookie hết hạn…) | Đọc lý do. Đặt tay hoặc từ chối đơn. Cookie hết hạn thì cập nhật cookie |
| ⚠ Không rõ | Đã bấm đặt giá nhưng không thấy thông báo thành công | Kiểm tra trên Yahoo (My オク → 入札中). Hệ thống **không tự thử lại** để tránh đặt hai lần |

Mỗi lần chỉ đặt một đơn, đơn sắp kết thúc được đặt trước. Ảnh chụp được giữ 30 ngày.

#### Vận chuyển Nhật – Việt (cân khi hàng về kho Việt Nam)

- Menu **🚚 Bảng giá ship Nhật–Việt** (`/shipping`): bảng giá cước bay theo cân, các mặt hàng phụ thu và lưu ý.
  Nội dung sửa ở **Cài đặt → Vận chuyển Nhật–Việt** trong `/admin`.
- Phí vận chuyển Nhật–Việt của từng đơn do admin **tự nhập** (cân + số tiền) ở thẻ đơn hàng; không có bảng tự tính.
- **Hoàn thành đơn**: khi khách đã nhận hàng, bấm **✅ Đánh dấu đã hoàn thành** ở thẻ đơn (đơn "Đã thanh toán"; nếu có phí ship
  Nhật–Việt thì khách phải trả xong). Đơn chuyển "Đã hoàn thành", khách được báo, sản phẩm tự bỏ khỏi giỏ hàng của khách.
  Chọn "Đã giao / đã nhận" ở phần giao hàng cũng có tác dụng tương tự.
- Thứ tự thanh toán: khách trả **tiền hàng trước**; phí vận chuyển Nhật–Việt chỉ thanh toán được khi đơn đã trả tiền hàng.
- Phí này **không nằm trong tiền thanh toán đơn hàng** (ghi rõ dưới "Giá dự kiến", trong hóa đơn và điều khoản).
- Hàng về kho Việt Nam: ở **Đơn đặt giá**, nhập **cân nặng** và **phí** (thêm phụ thu/ghi
  chú) → **Gửi phí cho khách**. Khách được báo và **thanh toán bằng số dư** ở trang Đơn đấu giá (hoặc bạn bấm **Đã
  thu phí trực tiếp** nếu khách trả tiền mặt/chuyển khoản riêng).
- Bật **"Khách phải thanh toán phí vận chuyển trước khi nhận hàng"** (mặc định): **mã đơn hàng, phiếu nhận hàng (QR)
  và địa chỉ kho chỉ hiện sau khi khách trả phí**; trước đó không chuyển được sang "Sẵn sàng lấy / Đã gửi / Đã giao".
- **Giá dự kiến** khi đặt giá và nâng giá = tiền hàng + ship nội địa Nhật + phí đặt hộ. Tiền cọc chỉ được trừ khi khách
  thanh toán hóa đơn cuối cùng.

#### Giỏ hàng

- Nút **🛒 Thêm vào giỏ hàng** ở trang sản phẩm (và nút 🛒 nhỏ trên ảnh mỗi sản phẩm ở trang tìm kiếm) để khách lưu
  lại. Trang **Giỏ hàng** (`/cart`, nút 🛒 trên thanh nút thay cho nút hạng thành viên) hiện giá hiện tại trên Yahoo,
  thời gian còn lại (sắp kết thúc xếp trước), nút Đặt giá / Xem / Xóa và xóa nhanh các sản phẩm đã kết thúc.
- Khách chưa đăng nhập vẫn lưu được (trên trình duyệt); đăng nhập xong giỏ tự gộp vào tài khoản. Hạng thành viên vẫn
  xem ở trang Tài khoản.

#### Nút liên hệ Zalo

Nút **Zalo** nổi ở góc phải mọi trang (và mục **Hỗ trợ** trong trang Tài khoản) mở `https://zalo.me/<số>`: điện thoại
mở thẳng ứng dụng Zalo, máy tính mở Zalo Web. Đổi số ở **Cài đặt → Liên hệ Zalo** trong `/admin` (mặc định
0796969444); để trống để ẩn nút.

#### Thông báo trên trình duyệt (Web Push) và đồng bộ giá

- Mỗi thông báo mới (bị vượt giá, thắng đấu giá, hàng tới kho Nhật/Việt Nam, cập nhật giao hàng…) được **đẩy tới
  trình duyệt** của khách, hiện cả khi khách không mở website. Khách bật bằng thẻ "🔔 Bật thông báo" hoặc ở **Tài
  khoản → Thông báo trên trình duyệt** (có nút gửi thử / tắt). Cần chạy HTTPS (có tên miền + Caddy).
- iPhone/iPad (iOS 16.4+): khách phải **Thêm vào MH chính** rồi mở web từ biểu tượng đó mới bật được thông báo.
- Khóa VAPID tự sinh lần đầu và lưu trong cơ sở dữ liệu (khóa bí mật được mã hóa bằng `SECRET_KEY`); đừng xóa/đổi
  `SECRET_KEY` nếu không khách phải bật thông báo lại.
- **Đồng bộ giá với Yahoo mỗi 3 phút**: giá trên trang sản phẩm tự cập nhật (cả lượt đấu, giờ kết thúc khi Yahoo tự gia
  hạn), kết quả tìm kiếm và kiểm tra "bị vượt giá" cũng 3 phút/lần. Đổi bằng `PRICE_SYNC_MS` (mili giây, tối thiểu 15000).
  Không còn đồng bộ 30 giây: mỗi phiên (kể cả đơn đã đặt giá sắp kết thúc) hỏi Yahoo tối đa 1 lần / 3 phút; trang Đơn tự
  làm mới mỗi 3 phút, nút "Cập nhật giá" (khách / admin) trả bản mới nhất trong chu kỳ đó. Sản phẩm chỉ tải khi có người
  xem, mọi người xem dùng chung một bản lưu đệm. Yahoo từ chối (HTTP 5xx/429/403) thì tạm dừng gửi yêu cầu
  (60 giây, tăng dần tới 10 phút), trang sản phẩm hiện bản tải gần nhất kèm cảnh báo.

#### Hành trình đơn hàng (theo dõi vận chuyển)

- Trang **Đơn đấu giá → 🧭 Hành trình**: khách xem từng bước: Thắng đấu giá → Đã thanh toán → Người bán gửi hàng tới
  kho Nhật → Đã tới kho Nhật, đang vận chuyển về kho Việt Nam → Đã về kho Việt Nam → Giao/nhận hàng; kèm lịch sử chi
  tiết.
- Admin (mục **Đơn đặt giá**, đơn đã thắng): chọn **đơn vị vận chuyển** (Japan Post, Yamato, Sagawa hoặc hãng khác kèm
  link tra cứu) và nhập **mã vận đơn** người bán gửi.
- Máy chủ **tự kiểm tra mỗi ngày lúc 12:00 (giờ Việt Nam)** mọi mã vận đơn chưa tới kho Nhật bằng trang theo dõi
  công khai của hãng; hãng báo **đã giao** → tự đánh dấu **"Đã tới kho Nhật"**, đơn chuyển "Đang vận chuyển về kho
  Việt Nam" và khách được báo. Máy chủ khởi động lại sau 12:00 mà hôm đó chưa kiểm tra thì tự chạy bù. Ngoài ra còn
  kiểm tra khi khách mở tab Hành trình (tối đa 30 phút/lần mỗi mã) và nút **↻ Kiểm tra tất cả ngay** ở mục Đơn đặt giá.
  Đổi giờ bằng `TRACKING_DAILY_AT=HH:MM` trong `.env`; tắt tự kiểm tra bằng `TRACKING_CHECK=0`.
- Hàng tới Việt Nam: bấm **🇻🇳 Đã về kho Việt Nam**. Khách chọn nhận tại kho được báo "Mời bạn tới lấy" (đơn chuyển
  "Sẵn sàng lấy tại kho"); khách chưa chọn được nhắc chọn cách nhận hàng.

#### Mã đơn hàng, mã vận đơn và phiếu nhận hàng

- Mỗi đơn có **mã đơn hàng** cố định dạng `DG000123`. Trang **Đơn đấu giá** của khách (đơn đã thắng) hiện khung mã
  đơn + **mã vận đơn** (hãng + số; thêm mã giao hàng tại Việt Nam nếu có), có nút sao chép.
- Nút **🧾 Phiếu nhận hàng**: phiếu có mã QR (chứa mã đơn), mã đơn, mã vận đơn, tên sản phẩm, khách hàng, nơi nhận;
  khách đưa màn hình hoặc **In phiếu** khi tới kho.
- Admin: ô tìm kiếm ở **Đơn đặt giá** nhận mã đơn (`DG000123`, `#123`) hoặc mã vận đơn; máy quét QR dạng bàn phím
  quét thẳng vào ô tìm kiếm để ra đúng đơn.

#### Giao hàng sau khi thanh toán

- Đơn đã thanh toán ("Hoàn tất") có nút **🚚 Tùy chọn giao hàng** ở trang Đơn đấu giá: khách chọn **Giao tận nơi**
  (tên, số điện thoại, địa chỉ; lần sau tự điền sẵn) hoặc **Nhận tại kho** (chọn một kho đang hoạt động). Khách đổi
  được cho tới khi bạn bắt đầu xử lý.
- Mục **Kho hàng** trong `/admin`: thêm/sửa/tạm tắt kho (tên, địa chỉ, điện thoại, giờ mở cửa, link bản đồ, ghi chú).
- Mục **Đơn đặt giá → 🚚 Chờ giao**: xem địa chỉ/kho khách chọn, cập nhật trạng thái (Đang chuẩn bị → Đã gửi hàng +
  mã vận đơn / Sẵn sàng lấy tại kho → Đã giao). Mỗi lần cập nhật khách nhận thông báo.

#### Hạng thành viên & phí đặt hộ

Khách được xếp 5 hạng **BRONZE → SILVER → GOLD → PLATINUM → TITANIUM**, mỗi hạng có phí đặt hộ riêng
(% trên tiền hàng + phí cố định mỗi đơn).

- **Cài đặt → Hạng thành viên & phí đặt hộ**: chỉnh mốc chi tiêu và phí của từng hạng. Khách tự lên hạng khi tổng
  tiền hàng của các đơn **đã hoàn tất** đạt mốc (mặc định 20tr / 50tr / 100tr / 200tr ₫, chỉnh được).
- **Người dùng → Sửa → Hạng thành viên**: gán hạng tay cho khách (VIP…) hoặc để "Tự động theo chi tiêu".
- Khách thấy biểu tượng hạng trên header (cạnh nút Tài khoản), trong trang Tài khoản (phí hiện tại, còn bao nhiêu để
  lên hạng, bảng các mốc) và trong khung đặt giá. Phí được chốt vào đơn lúc tạo; đổi phí không ảnh hưởng đơn cũ.

#### Email xác minh khi đăng ký (SMTP)

Mục **Email** trong `/admin`:

1. Chọn nhanh mẫu **Gmail / Zoho / Outlook** hoặc tự nhập máy chủ SMTP, cổng (587 = STARTTLS, 465 = SSL), tài khoản,
   mật khẩu, email người gửi. Với **Gmail**: bật xác minh 2 bước rồi tạo **Mật khẩu ứng dụng** (App password, 16 ký
   tự) tại myaccount.google.com/apppasswords; dùng mật khẩu đó, không dùng mật khẩu Gmail. Mật khẩu SMTP được mã hóa
   bằng `SECRET_KEY` và không hiển thị lại.
2. Nhập **Địa chỉ website** (ví dụ `https://omise.vn`) để link trong email đúng tên miền.
3. Bấm **Gửi email thử** tới hộp thư của bạn.
4. Sửa **mẫu email kích hoạt** (tiêu đề và nội dung HTML, có xem trước). Biến: `{{name}}`, `{{link}}` (bắt buộc),
   `{{site}}`.
5. Bật **"Bắt buộc xác minh email khi đăng ký"**. Từ đó khách đăng ký sẽ nhận email; bấm link trong email (hiệu lực
   24 giờ) là tài khoản tự kích hoạt và đăng nhập luôn. Chưa xác minh thì không đăng nhập được (có nút gửi lại
   email). Admin có thể kích hoạt tay ở mục **Người dùng** (lọc "Chưa xác minh" → **Kích hoạt**).
6. **Email thông báo đơn hàng** (bật sẵn): khách nhận email khi đã đặt giá, thắng/không thắng, đã nhận thanh toán,
   có phí ship Nhật–Việt, hàng tới kho Nhật/về Việt Nam, sẵn sàng lấy/đã gửi, đơn hoàn thành, nạp tiền được duyệt,
   bị vượt giá. Tắt được ở mục Email; khách tự tắt ở trang **Tài khoản**.
7. **Quên mật khẩu** (cần SMTP): ở trang đăng nhập khách bấm **Quên mật khẩu?**, nhập email → nhận link đặt lại mật
   khẩu (hiệu lực 1 giờ, dùng một lần). Đặt xong, mọi thiết bị đang đăng nhập tài khoản đó bị đăng xuất.

**Quên mật khẩu quản trị?** Đặt lại bằng dòng lệnh trên VPS:

```bash
cd /opt/yahoo-auction && sudo docker compose exec app node src/cli.js reset-password ban@email.com MatKhauMoi123
```

Các lệnh khác: `create-admin <email> <mật-khẩu> [tên]` (tạo hoặc nâng quyền quản trị), `unlock <email>`,
`list-admins`.

### 11. Vận hành hằng ngày

Chạy các lệnh trong thư mục `/opt/yahoo-auction`:

| Việc | Lệnh |
| --- | --- |
| Xem log ứng dụng | `sudo docker compose logs -f app` |
| Xem log MariaDB | `sudo docker compose logs -f db` |
| Xem log HTTPS (Caddy) | `sudo docker compose --profile https logs -f caddy` |
| Áp dụng thay đổi trong `.env` | `sudo docker compose up -d` (có tên miền thì thêm `--profile https`) |
| Khởi động lại | `sudo docker compose restart` |
| Dừng hẳn | `sudo docker compose --profile https down` |
| Cập nhật phiên bản mới từ GitHub | `sudo bash deploy/update.sh` (xem [bước 12](#12-cập-nhật-khi-có-code-mới-trên-github)) |
| Xem tài nguyên đang dùng | `sudo docker stats --no-stream` |

#### Sao lưu và khôi phục MariaDB

Dữ liệu (người dùng, tỷ giá, cài đặt) nằm trong Docker volume `db_data`, không mất khi cập nhật hay khởi động lại.
**Không** chạy `docker compose down -v` (tùy chọn `-v` sẽ xóa luôn dữ liệu).

Sao lưu (tạo file `.sql.gz` trong thư mục `backups/`):

```bash
cd /opt/yahoo-auction && sudo mkdir -p backups && sudo docker compose exec -T db sh -c 'mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" --single-transaction "$MARIADB_DATABASE"' | gzip | sudo tee backups/db-$(date +%F).sql.gz > /dev/null
```

Tự động sao lưu lúc 3 giờ sáng mỗi ngày và giữ 14 ngày gần nhất: mở crontab của root bằng `sudo crontab -e`, thêm dòng:

```
0 3 * * * cd /opt/yahoo-auction && mkdir -p backups && docker compose exec -T db sh -c 'mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" --single-transaction "$MARIADB_DATABASE"' | gzip > backups/db-$(date +\%F).sql.gz && find backups -name 'db-*.sql.gz' -mtime +14 -delete
```

Khôi phục từ một bản sao lưu (ghi đè dữ liệu hiện tại):

```bash
cd /opt/yahoo-auction && gunzip -c backups/db-2026-01-31.sql.gz | sudo docker compose exec -T db sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" "$MARIADB_DATABASE"'
```

Nên chép thư mục `backups/` và file `.env` sang máy khác định kỳ. Chứng chỉ HTTPS được Caddy lưu trong Docker volume
và tự gia hạn.

**Lưu ý về mật khẩu MariaDB:** `DB_PASSWORD` và `DB_ROOT_PASSWORD` trong `.env` chỉ được dùng **lần đầu** khi MariaDB
tạo dữ liệu. Đừng sửa hai dòng này sau đó, nếu không website sẽ không kết nối được database.

**Đổi cổng:** sửa `APP_PORT=` trong `.env` (ví dụ `8080`), mở cổng đó ở tường lửa, rồi `sudo docker compose up -d`.

**Chuyển từ IP sang tên miền về sau:** trỏ tên miền (bước 5), mở cổng 80/443 (bước 4), rồi chạy:

```bash
sudo sed -i 's/^APP_BIND=.*/APP_BIND=127.0.0.1/' .env
```

```bash
sudo DOMAIN=yahoo.tenmien.com bash deploy/install.sh
```

Sau đó có thể đóng cổng 3000: `sudo ufw delete allow 3000/tcp`.

### 12. Cập nhật khi có code mới trên GitHub

#### Cách 1: Chạy một lệnh trên VPS

Mỗi khi đã push code mới lên GitHub, SSH vào VPS và chạy:

```bash
cd /opt/yahoo-auction && sudo bash deploy/update.sh
```

Script `deploy/update.sh` sẽ:

1. Lấy code mới từ GitHub. Nếu không có gì mới thì báo "Đã là phiên bản mới nhất" và dừng.
2. **Sao lưu database** vào `backups/db-<ngày-giờ>-before-<commit>.sql.gz` (tự xóa bản cũ hơn 14 ngày). Nếu sao lưu
   lỗi, script dừng lại và không cập nhật.
3. Cập nhật code, build lại image, khởi động lại container và chờ website chạy lại bình thường.

Tùy chọn thêm:

| Muốn | Lệnh |
| --- | --- |
| Build lại dù GitHub không có gì mới | `sudo FORCE=1 bash deploy/update.sh` |
| Bỏ qua bước sao lưu | `sudo SKIP_BACKUP=1 bash deploy/update.sh` |
| Lấy code từ nhánh khác | `sudo BRANCH=main bash deploy/update.sh` |

**Quay về phiên bản trước** nếu bản mới có lỗi. Xem danh sách commit:

```bash
cd /opt/yahoo-auction && git log --oneline -10
```

Quay về một commit cụ thể (thay `abc1234` bằng mã commit muốn quay về), rồi build lại:

```bash
sudo git reset --hard abc1234 && sudo bash deploy/install.sh
```

Nếu cần, khôi phục cả database từ file `backups/...-before-....sql.gz` như mục 11. Lần chạy `update.sh` tiếp theo sẽ lại
đưa code lên bản mới nhất trên GitHub.

#### Cách 2: Tự động triển khai mỗi khi push lên GitHub (GitHub Actions)

File `.github/workflows/deploy.yml` đã có sẵn. Mỗi lần push lên nhánh `main` hoặc `claude/loving-ramanujan-w1rh0t`:

1. GitHub chạy toàn bộ test (kèm MariaDB).
2. Test đạt thì GitHub SSH vào VPS và chạy `deploy/update.sh` như cách 1.

Khi chưa cấu hình các secret ở bước 4 bên dưới, GitHub chỉ chạy test và bỏ qua bước triển khai. Muốn đổi nhánh nào
được tự triển khai, sửa mục `branches:` trong file workflow.

**Bước 1. Tạo khóa SSH riêng cho việc triển khai.** Làm trên máy tính của bạn, không đặt mật khẩu cho khóa:

```bash
ssh-keygen -t ed25519 -f deploy_key -N "" -C github-deploy
```

Lệnh này tạo hai file: `deploy_key` (khóa riêng, dán vào GitHub) và `deploy_key.pub` (khóa công khai, đặt lên VPS).

**Bước 2. Tạo user `deploy` trên VPS** (an toàn hơn dùng root). User này chỉ được phép chạy đúng script cập nhật
bằng quyền root. Chạy trên VPS:

```bash
sudo adduser --disabled-password --gecos "" deploy
```

```bash
sudo mkdir -p /home/deploy/.ssh && sudo nano /home/deploy/.ssh/authorized_keys
```

Dán **toàn bộ nội dung file `deploy_key.pub`** vào file vừa mở, lưu lại, rồi sửa quyền:

```bash
sudo chown -R deploy:deploy /home/deploy/.ssh && sudo chmod 700 /home/deploy/.ssh && sudo chmod 600 /home/deploy/.ssh/authorized_keys
```

Cho phép `deploy` chạy script cập nhật bằng sudo mà không cần mật khẩu:

```bash
echo 'deploy ALL=(root) NOPASSWD: /usr/bin/bash /opt/yahoo-auction/deploy/update.sh' | sudo tee /etc/sudoers.d/yahoo-deploy
```

```bash
sudo chmod 440 /etc/sudoers.d/yahoo-deploy && sudo visudo -c
```

Dòng cuối phải báo `parsed OK`.

**Bước 3. Lấy "dấu vân tay" của VPS** để GitHub chắc chắn đang kết nối đúng máy. Làm trên máy tính của bạn:

```bash
ssh-keyscan IP-VPS
```

**Bước 4. Khai báo secret trên GitHub.** Vào repository → **Settings → Secrets and variables → Actions → New
repository secret**, tạo lần lượt:

| Tên secret | Giá trị |
| --- | --- |
| `VPS_HOST` | IP hoặc tên miền của VPS |
| `VPS_USER` | `deploy` |
| `VPS_SSH_KEY` | Toàn bộ nội dung file `deploy_key` (gồm cả dòng `-----BEGIN…` và `-----END…`) |
| `VPS_KNOWN_HOSTS` | Toàn bộ kết quả lệnh `ssh-keyscan` ở bước 3 |
| `VPS_PORT` | (tùy chọn) Cổng SSH nếu không phải `22` |
| `VPS_APP_DIR` | (tùy chọn) Thư mục mã nguồn nếu không phải `/opt/yahoo-auction` |

Sau đó xóa file `deploy_key` trên máy tính (hoặc cất ở nơi an toàn).

**Bước 5. Kiểm tra.** Vào tab **Actions** của repository → chọn workflow **Test & Deploy** → **Run workflow** để chạy
thử ngay, hoặc push một commit bất kỳ. Bấm vào lần chạy để xem log. Bước "Triển khai lên VPS" sẽ in ra đúng nội dung
mà `update.sh` in trên VPS.

> **Lưu ý bảo mật:** với cách này, ai push được vào nhánh triển khai thì cũng chạy được code trên VPS. Chỉ cấp quyền
> ghi repository cho người tin cậy, và nên bật **Branch protection** cho nhánh đó (Settings → Branches).

#### Nâng cấp từ bản cũ chưa có database (v1)

Nếu VPS đang chạy bản đầu tiên (chưa có đăng nhập, trang quản trị, MariaDB), **không cần cài MariaDB riêng**. MariaDB
chạy trong Docker cùng website. Chạy trên VPS (thay `ban@email.com` bằng email quản trị của bạn):

```bash
cd /opt/yahoo-auction && sudo git pull
```

```bash
sudo ADMIN_EMAIL=ban@email.com bash deploy/install.sh
```

Có tên miền thì thêm `DOMAIN=` giống lúc cài (nếu đã có trong `.env` thì không cần):

```bash
sudo DOMAIN=yahoo.tenmien.com ADMIN_EMAIL=ban@email.com bash deploy/install.sh
```

Script sẽ bổ sung các biến còn thiếu vào `.env` (mật khẩu MariaDB, tài khoản quản trị), giữ nguyên cấu hình cũ (tên
miền, cổng, key dịch), tạo container `yahoo-auction-db` và in ra mật khẩu quản trị. Từ các lần sau, cập nhật bằng
`sudo bash deploy/update.sh` như cách 1.

### 13. Xử lý sự cố thường gặp

| Hiện tượng | Nguyên nhân và cách xử lý |
| --- | --- |
| Trình duyệt không mở được `http://IP-VPS:3000` | Kiểm tra `sudo docker compose ps`; kiểm tra tường lửa ufw **và** tường lửa trên trang quản trị VPS đã mở cổng 3000; trong `.env` phải là `APP_BIND=0.0.0.0`. |
| Tên miền không lên HTTPS | Tên miền chưa trỏ đúng IP (`getent hosts yahoo.tenmien.com`), cổng 80/443 chưa mở, hoặc Cloudflare đang bật proxy ở lần cài đầu. Xem log: `sudo docker compose --profile https logs caddy`. Sửa xong chạy lại bước 7. |
| `port is already allocated` khi chạy | Cổng 80/443 đang bị Nginx/Apache chiếm (`sudo ss -ltnp \| grep -E ':80\|:443'`). Tắt dịch vụ đó (`sudo systemctl disable --now nginx`) hoặc dùng Nginx làm proxy tới `127.0.0.1:3000` thay cho Caddy. |
| Trang báo "Không kết nối được tới Yahoo" hoặc "Yahoo trả về lỗi HTTP 403" | VPS đặt ở châu Âu/Anh bị Yahoo chặn, hoặc IP bị Yahoo hạn chế. Thử `curl -sI https://auctions.yahoo.co.jp/` trên VPS; nếu không được thì cần VPS ở khu vực khác. |
| Tiêu đề/mô tả không được dịch, hiện thông báo "Google tạm chặn…" | Làm bước 9 (dùng key Google Cloud). |
| Build lỗi khi `npm ci` | VPS không ra được Internet hoặc thiếu RAM. Kiểm tra `curl -I https://registry.npmjs.org/`; VPS 512 MB RAM nên tạo thêm swap. |
| Container `app` khởi động lại liên tục, log báo "Không kết nối được MariaDB" hoặc `Access denied` | Thường do đã sửa `DB_PASSWORD` sau lần cài đầu. Trả lại giá trị cũ trong `.env`. Nếu đây là cài mới chưa có dữ liệu cần giữ: `sudo docker compose down -v` rồi chạy lại bước 7 (**xóa toàn bộ dữ liệu**). |
| Không đăng nhập được quản trị | Đặt lại mật khẩu bằng lệnh `reset-password` ở bước 10. Báo "thử quá nhiều lần" thì đợi 15 phút. |
| `update.sh` báo "thư mục trên VPS có thay đổi khác với GitHub" | Có người sửa file trực tiếp trên VPS. Xem bằng `sudo git status`. Không cần giữ thì chạy `sudo git reset --hard origin/<nhánh>` rồi chạy lại `update.sh`. |
| GitHub Actions báo `Permission denied (publickey)` | Khóa trong `VPS_SSH_KEY` không khớp với `/home/deploy/.ssh/authorized_keys`, hoặc sai `VPS_USER`/`VPS_PORT`. |
| GitHub Actions báo `sudo: a password is required` | Chưa tạo đúng file `/etc/sudoers.d/yahoo-deploy` (bước 2 cách 2), hoặc thư mục mã nguồn khác `/opt/yahoo-auction`. |
| GitHub Actions báo `Host key verification failed` | `VPS_KNOWN_HOSTS` sai hoặc VPS đã cài lại. Chạy lại `ssh-keyscan IP-VPS` và cập nhật secret. |
| Muốn xem lỗi chi tiết | `sudo docker compose logs --tail 200 app db` |

## Chạy không dùng Docker

Cần Node.js 20 trở lên và một máy chủ MariaDB (hoặc MySQL 8) với database rỗng, ví dụ:

```sql
CREATE DATABASE yahoo_auction CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'yahoo'@'localhost' IDENTIFIED BY 'mat-khau';
GRANT ALL PRIVILEGES ON yahoo_auction.* TO 'yahoo'@'localhost';
```

Bảng được tạo tự động khi khởi động. Khai báo kết nối và tài khoản quản trị bằng biến môi trường, rồi chạy:

```bash
npm install
```

```bash
DB_HOST=127.0.0.1 DB_USER=yahoo DB_PASSWORD=mat-khau DB_NAME=yahoo_auction ADMIN_EMAIL=ban@email.com ADMIN_PASSWORD=MatKhau123 npm start
```

Mở http://127.0.0.1:3000. Để mở cho máy khác trong mạng LAN truy cập: `HOST=0.0.0.0 npm start`.

Chạy test (không cần mạng, dùng dữ liệu mẫu trong `test/fixtures`). Các test về tài khoản, quản trị và API cần một
database MariaDB **trống** (dữ liệu trong đó sẽ bị xóa). Không có `TEST_DATABASE_URL` thì các test đó được bỏ qua:

```bash
TEST_DATABASE_URL=mysql://test:testpw@127.0.0.1:3306/yahoo_test npm test
```

## Cấu hình (biến môi trường)

| Biến | Ý nghĩa |
| --- | --- |
| `PORT`, `HOST` | Cổng và địa chỉ lắng nghe (mặc định `3000`, `127.0.0.1`). |
| `JPY_VND_RATE` | Tỷ giá ban đầu 1 ¥ = ? ₫ (mặc định `170`); chỉ dùng lần đầu, sau đó chỉnh trong `/admin`. |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Kết nối MariaDB (mặc định `127.0.0.1`, `3306`, `yahoo`, trống, `yahoo_auction`). Trong Docker, `DB_HOST` tự là `db`. |
| `DATABASE_URL` | Thay cho các biến trên, dạng `mysql://user:pass@host:3306/dbname`. |
| `DB_ROOT_PASSWORD` | Chỉ dùng trong Docker, là mật khẩu root của container MariaDB. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | Khi khởi động: tạo tài khoản quản trị nếu email chưa có; nếu có rồi thì chỉ đảm bảo là quản trị viên (không đổi mật khẩu). |
| `AUTH_RATE_LIMIT` | Số lần thử đăng nhập/đăng ký tối đa mỗi IP trong 15 phút (mặc định `20`). |
| `API_RATE_LIMIT`, `SEARCH_RATE_LIMIT`, `IMG_RATE_LIMIT` | Số yêu cầu tối đa mỗi IP mỗi phút: API chung (mặc định `300`), tìm kiếm/dịch (`60`), ảnh (`600`). |
| `PUBLIC_URL` | Địa chỉ công khai, vd `https://omise.vn` (dùng cho canonical, sitemap, Open Graph). Bỏ trống thì tự lấy theo tên miền đang truy cập. |
| `SECRET_KEY` | Khóa mã hóa cookie Yahoo (tự sinh). **Không đổi** sau khi đã lưu tài khoản Yahoo. |
| `CHROMIUM_PATH` | Đường dẫn Chromium khi chạy không dùng Docker (Docker đã cài sẵn). |
| `AUTO_BID_WORKER` | Đặt `0` để tắt bộ xử lý tự đặt giá. |
| `TRUST_PROXY` | Proxy được tin để lấy IP thật và nhận biết HTTPS (mặc định `loopback, uniquelocal`, hợp với Caddy/Nginx trên cùng máy). |
| `TRANSLATE_PROVIDERS` | Thứ tự thử các dịch vụ dịch, mặc định `deepl,googlecloud,libre,google`. Dịch vụ thiếu key sẽ bị bỏ qua. |
| `DEEPL_API_KEY` | Key DeepL (key kết thúc bằng `:fx` sẽ dùng gói Free). |
| `GOOGLE_API_KEY` | Key Google Cloud Translation API (v2). |
| `LIBRETRANSLATE_URL`, `LIBRETRANSLATE_API_KEY` | Máy chủ LibreTranslate (tự cài hoặc thuê). |

### Về dịch tự động

Trang được dịch bằng Google Dịch **trên trình duyệt của khách** (nút nổi "Dịch trang", xem mục 9). Máy chủ
không dịch tiêu đề/mô tả nữa (API vẫn nhận `translate=1` nếu cần). Endpoint Google dùng ở đây là endpoint công khai
**không chính thức**; nếu Google từ chối thì trang hiện bản gốc tiếng Nhật kèm nút thử lại.

Dịch vụ dịch phía máy chủ (dự phòng dịch từ khóa, tên sản phẩm trong đơn) có thể dùng `GOOGLE_API_KEY` (Google Cloud
Translation) hoặc `DEEPL_API_KEY`, ví dụ:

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
src/db.js         Kết nối MariaDB (mysql2), tự tạo bảng, đọc/ghi cài đặt
src/auth.js       Đăng ký, đăng nhập, phiên cookie, phân quyền, chống CSRF, giới hạn số lần thử
src/admin.js      API quản trị /api/admin/*: thống kê, tỷ giá, người dùng, cài đặt
src/bids.js       Đơn đặt giá hộ, ví tiền cọc (giữ/hoàn/mất cọc), hàng đợi quản trị
src/items.js      Bộ nhớ đệm sản phẩm Yahoo dùng chung
src/autobid.js    Tự đặt giá: tài khoản Yahoo (cookie mã hóa), hàng đợi, API quản trị
src/yahoo-bot.js  Điều khiển Chromium (playwright-core): kiểm tra đăng nhập, đặt giá, chụp màn hình
src/crypto.js     Mã hóa AES-256-GCM bằng SECRET_KEY
src/topups.js     Yêu cầu nạp tiền, duyệt nạp, hóa đơn, thu tiền từ ví
src/vietqr.js     Tạo mã VietQR (chuẩn EMVCo/NAPAS) và ảnh QR SVG
src/cli.js        Lệnh quản trị: create-admin, reset-password, unlock, list-admins
src/yahoo.js      Tải trang Yahoo, đọc JSON __NEXT_DATA__, chuẩn hóa dữ liệu, làm sạch HTML mô tả
src/translate.js  Dịch nhiều nhà cung cấp, gộp yêu cầu, chia nhỏ văn bản dài, bộ nhớ đệm
src/cache.js      Bộ nhớ đệm TTL trong RAM
public/           Giao diện (HTML/CSS/JS thuần, không cần build): index.html + app.js, admin.html + admin.js
test/             Test bằng node:test với dữ liệu mẫu
```

Yahoo hiện dựng trang bằng Next.js, nên dữ liệu được đọc từ thẻ `<script id="__NEXT_DATA__">` thay vì bóc tách
HTML. Nếu Yahoo đổi đường dẫn bên trong JSON, mã có cơ chế dò tìm dự phòng. Nếu cấu trúc thay đổi hoàn toàn, API sẽ
trả về thông báo lỗi rõ ràng.

## Sao lưu lên Google Drive

Mục **💾 Sao lưu** trong `/admin`:

1. **Kết nối Google Drive** (làm một lần): tạo OAuth client loại *Web application* trong Google Cloud Console (bật Google
   Drive API, OAuth consent screen loại External và bấm *Publish app*), thêm **Authorized redirect URI** đúng như trang
   hiển thị (`https://<tên miền>/api/admin/backup/google/callback`), dán Client ID + Client secret rồi bấm **Lưu & kết nối**.
   Quyền xin là `drive.file`: website chỉ thấy file do chính nó tạo, không đọc được file khác trong Drive.
2. **Lịch**: tắt / mỗi 6 giờ / mỗi 12 giờ / hằng ngày / hằng tuần (chọn giờ Việt Nam), giữ lại N bản mới nhất (bản cũ vào
   Thùng rác của Drive). Sao lưu tự động thất bại thì admin nhận thông báo.
3. **Sao lưu lên Drive ngay** hoặc **Tải bản sao lưu về máy** (không cần Drive).

Mỗi bản là 1 file `daugia-backup-YYYYMMDD-HHMM.tar.gz` gồm `source/` (toàn bộ mã nguồn, bỏ `node_modules`, `.git`;
không kèm `.env` trừ khi bật tùy chọn), `database.sql` (toàn bộ cơ sở dữ liệu) và `KHOI-PHUC.txt` (hướng dẫn khôi phục).
Khôi phục dữ liệu:

```bash
sudo docker compose exec -T db sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" yahoo_auction' < database.sql
```

Lưu ý: giữ riêng file `.env` (nhất là `SECRET_KEY`) – thiếu nó thì cookie Yahoo, mật khẩu SMTP đã mã hóa không giải mã được.

## Đổi tên miền (vd sang omise.vn)

1. **DNS**: tạo bản ghi `A` cho `omise.vn` (và `www.omise.vn` nếu muốn) trỏ về IP VPS. Kiểm tra: `getent hosts omise.vn`.
2. **Trên VPS**:

   ```bash
   cd /opt/yahoo-auction && sudo bash deploy/update.sh
   sudo bash deploy/change-domain.sh omise.vn
   ```

   Script ghi `DOMAIN`, `PUBLIC_URL`, `OLD_DOMAINS` vào `.env`, đặt "Địa chỉ website" = `https://omise.vn`, khởi động lại
   Caddy (tự xin HTTPS) và ứng dụng. Tên miền cũ (và `www.omise.vn`) **chuyển hướng 301** sang `https://omise.vn`, giữ
   nguyên đường dẫn. Không muốn chuyển hướng: `sudo NO_REDIRECT=1 bash deploy/change-domain.sh omise.vn`.
3. **Sau khi đổi**: đăng nhập lại (cookie đăng nhập gắn với tên miền); cập nhật **Authorized redirect URI** của Google
   Drive thành `https://omise.vn/api/admin/backup/google/callback` rồi bấm "Lưu & kết nối lại" ở mục Sao lưu; thêm
   `omise.vn` vào Google Search Console và gửi `https://omise.vn/sitemap.xml` (dùng công cụ *Change of address* nếu tên
   miền cũ đã có trong Search Console); nếu email gửi từ tên miền cũ thì đổi "Email người gửi" ở mục Email.

## Quy trình đấu giá (trang + popup)

- Trang **📋 Quy trình đấu giá** (`/process`, có trên thanh danh mục và trong sitemap).
- Khách đã đăng nhập thấy **popup quy trình** khi đăng nhập/vào website, nhắc lại sau **12 giờ** (tính theo từng khách,
  trên mọi thiết bị). Sửa nội dung (HTML, có xem trước), bật/tắt và số giờ ở **Cài đặt → Quy trình đấu giá**; tích
  "Hiện lại popup cho tất cả khách" khi vừa đổi nội dung quan trọng.

## SEO và bảo mật

- **SEO**: máy chủ chèn sẵn `<title>`, mô tả, `canonical`, Open Graph/Twitter và dữ liệu có cấu trúc (WebSite + tìm kiếm,
  Organization, Product cho trang sản phẩm) cho từng trang. Có `/robots.txt` và `/sitemap.xml` (trang chủ, danh mục,
  bảng giá ship, điều khoản). Trang riêng tư (đăng nhập, tài khoản, đơn hàng, giỏ hàng, quản trị) gắn `noindex`.
  Sau khi go-live: khai báo `https://<tên miền>/sitemap.xml` trong Google Search Console.
- **Search Console**:
  - Xác minh bằng DNS (khuyên dùng), hoặc dán phần `content` của thẻ meta vào `GOOGLE_SITE_VERIFICATION` trong `.env`
    (Bing: `BING_SITE_VERIFICATION`) rồi chạy `deploy/update.sh`.
  - Trang chủ trả sẵn nội dung (h1, danh mục, dịch vụ) nên Google đọc được ngay, không cần chạy JavaScript.
  - Trang danh mục có tiêu đề riêng, BreadcrumbList và CollectionPage; giao diện dùng cùng tiêu đề với máy chủ.
  - Trang sản phẩm: tiêu đề tiếng Việt, Product (giá gồm thuế, tình trạng, hạn giá = giờ kết thúc, thương hiệu,
    tối đa 5 ảnh) và BreadcrumbList.
  - Trang không lập chỉ mục (`noindex, follow`): sản phẩm đã kết thúc, sản phẩm Yahoo báo không còn, hàng người lớn.
  - Ảnh `/img` mở cho Google (hiện ảnh trong kết quả tìm kiếm).
  - Tìm kiếm theo từ khóa tự do bị chặn trong robots.txt (có vô số biến thể, tốn lượt thu thập).
  - Sitemap có `lastmod`.
  - Nếu bật "Yêu cầu đăng nhập" trong admin, Google sẽ không thấy sản phẩm.
- **Cloudflare chặn IP nước ngoài**: Googlebot thu thập từ IP Mỹ. Nếu luật WAF thách thức (challenge) IP ngoài Việt
  Nam, phải miễn cho bot đã xác minh, nếu không Google chỉ thấy trang challenge và không lập chỉ mục được:
  `(ip.geoip.country ne "VN" and not cf.client.bot)` → Managed Challenge. Trong Security → Bots, để "Verified bots"
  là Allow (không bật Bot Fight Mode chặn bot tốt).
- **Trang đích theo từ khóa** (máy chủ trả sẵn HTML, có FAQ + Service + Breadcrumb dạng JSON-LD, nằm trong sitemap và
  được liên kết từ trang chủ + chân trang): `/dau-gia-ho-yahoo`, `/xach-tay-hang-nhat`, `/mua-do-nhat-cu`.
  Nội dung sửa trong `src/landing.js`.
- **Header bảo mật**: Content-Security-Policy (chỉ chạy script của chính website), chống nhúng khung (clickjacking),
  `nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS khi chạy HTTPS.
- **Chống lạm dụng**: giới hạn tần suất theo IP cho toàn bộ API, tìm kiếm/dịch, ảnh và đăng nhập/đăng ký.
- **Ảnh qua máy chủ (`/img`)**: chỉ máy chủ ảnh Yahoo, không đi theo chuyển hướng, chỉ nhận JPEG/PNG/GIF/WebP/AVIF
  (không SVG/HTML).
- Các phần đã có từ trước: mật khẩu băm scrypt, cookie phiên `HttpOnly` + `SameSite=Lax` (+ `Secure` khi HTTPS),
  chống CSRF (bắt buộc JSON + kiểm tra Origin), truy vấn SQL dùng tham số, HTML (mô tả, điều khoản, bảng giá) được làm
  sạch ở máy chủ, dữ liệu nhạy cảm (cookie Yahoo, mật khẩu SMTP, khóa VAPID) mã hóa bằng `SECRET_KEY`, container chạy
  quyền `node` (không phải root), MariaDB không mở cổng ra ngoài.

## Lưu ý

Dữ liệu và hình ảnh thuộc về Yahoo! Auctions và người bán. Hãy dùng ở mức hợp lý (website đã có bộ nhớ đệm để hạn
chế số lần gọi tới Yahoo) và tuân thủ điều khoản sử dụng của Yahoo. Bản dịch tự động chỉ mang tính tham khảo: hãy
kiểm tra bản gốc trước khi đặt giá. Website này chỉ để xem; đấu giá và thanh toán vẫn thực hiện trên Yahoo (hoặc qua
dịch vụ mua hộ).

## Thời hạn lưu dữ liệu đơn

Đơn đã kết thúc được giữ **30 ngày** (đổi ở Quản trị → Cài đặt → "Thời hạn lưu dữ liệu đơn", 0 = giữ mãi), sau đó tự xóa hẳn
(đơn, hành trình, thông báo, ảnh chụp tự đặt giá). Áp dụng cho đơn không thắng / bị từ chối / khách hủy / mất cọc
(tính từ lúc phiên kết thúc) và đơn đã hoàn thành – khách đã nhận hàng (tính từ lúc hoàn thành). Đơn đang xử lý,
chưa thanh toán, đang vận chuyển hoặc còn giữ cọc không bị xóa. Lịch sử ví vẫn giữ để đối soát; số tiền của đơn đã xóa
được lưu ẩn danh (`order_stats_archive`) để biểu đồ doanh thu không bị hụt. Tự dọn mỗi 6 giờ (tắt bằng `ORDER_RETENTION=0`).

## Thông báo qua email cho khách

Khách bật/tắt ở Tài khoản → "Thông báo qua email" (có nút gửi thử). Email gửi cùng các sự kiện như thông báo trình duyệt:
bị vượt giá, thắng/thua, đơn cập nhật, hàng tới kho, giao hàng, nạp tiền. Cần cấu hình SMTP và bật "Email thông báo đơn hàng"
ở Quản trị → Email.

## Bot Telegram cho quản trị viên

Quản trị → Cài đặt → "Bot Telegram cho quản trị viên": dán token từ @BotFather (mã hóa bằng `SECRET_KEY`),
nhắn Start cho bot (hoặc thêm bot vào nhóm), bấm "Tìm Chat ID", chọn chat, Bật và "Gửi tin thử".
Bot gửi mọi thông báo của admin: đơn đặt giá mới, khách thanh toán đơn, thu phí vận chuyển, yêu cầu nạp tiền,
khách hủy đơn, khách mới đăng ký, sao lưu lỗi. Máy chủ cần ra được `api.telegram.org`.

## Chuyển sang VPS mới (một lệnh)

Trên **VPS cũ**, trong thư mục website:

```bash
sudo bash deploy/migrate.sh root@IP-VPS-MỚI
```

Script tự: tạm dừng app cũ (database vẫn chạy) → sao lưu database, `.env` (giữ nguyên `SECRET_KEY` để cookie Yahoo,
SMTP, Telegram, Google Drive còn giải mã được), mã nguồn kèm git, ảnh chụp tự đặt giá, chứng chỉ HTTPS → gửi sang VPS mới
qua SSH → cài Docker, khôi phục, so số dòng dữ liệu với VPS cũ → build và chạy. Cuối cùng chỉ cần đổi bản ghi DNS (A) sang IP mới.

Tùy chọn: `SSH_PORT=2222`, `TARGET_DIR=/opt/yahoo-auction`, `KEEP_OLD_RUNNING=1` (không tạm dừng web cũ).
Không SSH được từ VPS cũ sang VPS mới: `sudo bash deploy/migrate.sh export` trên VPS cũ, chép gói `/root/omise-migrate-*.tar.gz`
và `deploy/migrate.sh` sang VPS mới, rồi `sudo bash migrate.sh import /đường/dẫn/gói.tar.gz`.
Quay lui: trên VPS cũ `docker compose start app`.

## Tỷ giá theo DCOM Money Express

Quản trị → Tỷ giá → "Tỷ giá theo DCOM Money Express": tỷ giá web = tỷ giá JPY→VND trên
https://sendmoney.co.jp/vi/fx-rate + số ₫ cộng thêm (mặc định +10); DCOM lỗi thì tự lấy dự phòng từ
https://www.smileswallet.com/japan/vi/ty-gia/ty-gia-jpy-vnd/. Bấm "Cập nhật ngay từ DCOM" để cập nhật tay,
hoặc bật tự cập nhật theo chu kỳ (mặc định 30 phút). Tự động không áp dụng khi tỷ giá mới lệch quá 10% hoặc DCOM lỗi
(giữ tỷ giá cũ và báo admin/Telegram). Mọi lần đổi ghi vào lịch sử tỷ giá. Tắt bộ hẹn giờ bằng `RATE_AUTO=0`.

## Hạn thanh toán sau khi thắng

Mặc định **3 ngày** kể từ lúc admin báo thắng (Quản trị → Cài đặt → "Đặt giá hộ & tiền cọc"). Khách thấy hạn và thời gian
còn lại trên hóa đơn; còn 24 giờ thì được nhắc (web, trình duyệt, email). Quá hạn: báo khách và admin (kèm Telegram);
nếu bật "Quá hạn thì tự chuyển Mất cọc" thì đơn tự chuyển "Mất cọc". Kiểm tra mỗi 10 phút (tắt bằng `PAY_DEADLINE=0`).
Nội dung Quy trình / Điều khoản dùng `{{payDays}}` để luôn ghi đúng số ngày.

## Tự tuyên bố thắng khi phiên kết thúc

Mỗi 2 phút máy chủ xét các đơn "Đã đặt giá" có phiên Yahoo đã qua giờ kết thúc (đọc lại trang Yahoo; phiên được gia hạn
thì cập nhật giờ kết thúc và xét lại sau):

- **Giá tối đa của khách > giá cuối** → đơn tự chuyển **Thắng** (giá thắng, thuế, phí ship đọc từ Yahoo), khách và admin
  được báo (kèm Telegram). Hóa đơn **chờ admin xác nhận số tiền**: nút **🧾 Xác nhận hóa đơn** (tiền hàng khách trả ¥ đã
  gồm thuế nếu có + phí ship nội địa). Xác nhận xong khách mới thanh toán được, hạn thanh toán tính từ lúc đó.
- **Giá tối đa ≤ giá cuối** → không tự xử lý, báo admin kiểm tra thắng/thua (một lần).

Bật/tắt: Quản trị → Cài đặt → "Đặt giá hộ & tiền cọc" (mặc định bật); tắt hẳn bộ kiểm tra bằng `AUTO_WIN=0`.
