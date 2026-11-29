# Đấu Giá Nhật – Yahoo! Auctions bằng tiếng Việt

Website "bọc ngoài" [Yahoo! Auctions Japan](https://auctions.yahoo.co.jp/): đọc dữ liệu từ Yahoo, hiển thị toàn bộ ảnh
sản phẩm và tự động dịch tiêu đề, mô tả, danh mục sang tiếng Việt.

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

## Chạy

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
