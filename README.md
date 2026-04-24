# Shopify Pro Standalone App (TypeScript)

Đây là ứng dụng Shopify Độc Lập (Standalone App / Non-Embedded), giao tiếp với Shopify thông qua **GraphQL Admin API** và hệ thống **Webhook Tự động**. 

Kiến trúc phân tách rõ ràng:
- **`server/`**: Node.js + Express + SQLite. Đảm nhiệm xác thực OAuth 2.0, đăng ký Webhook và xử lý dữ liệu.
- **`client/`**: React + Vite. Dashboard quản lý đồng bộ dữ liệu hai chiều thực tế.

---

## 🚀 1. Chuẩn bị (Shopify Partner Dashboard)

Trước khi chạy code, bạn cần tạo một **App** trong trang Shopify Partner và thiết lập như sau:
- **App URL**: `http://localhost:3000` (hoặc dán đường link ngrok vào)
- **Allowed redirection URL(s)**: `http://localhost:3001/api/auth/callback` (Rất quan trọng!)
- **Embedded App**: **TẮT (False)** (Nằm trong mục Configuration / Settings).

Lấy 2 chìa khóa: `Client ID` và `Client Secret`.

---

## ⚙️ 2. Cấu hình Môi trường (Environment)

Cài đặt thư viện cho 2 bên:
```bash
cd server && npm install
cd ../client && npm install
```

Tạo file `.env` trong thư mục `server/`:
```env
PORT=3001
APP_URL=http://localhost:3001
CLIENT_ID=nhap_client_id_cua_ban
CLIENT_SECRET=nhap_client_secret_cua_ban
# 2 dòng dưới đây hệ thống sẽ TỰ ĐỘNG điền cho bạn sau khi Auth thành công
SHOPIFY_STORE_DOMAIN=
SHOPIFY_ACCESS_TOKEN=
```
*Lưu ý:* Nếu bạn có ý định dùng Ngrok để hứng Webhook, hãy đổi `APP_URL` thành link ngrok (Ví dụ: `https://xxx.ngrok.app`). Đừng quên đổi cả `Allowed redirection URL(s)` trên Shopify cho khớp nhé.

---

## 🔐 3. Vận hành Xác thực (Auto OAuth Flow)

Chúng ta không lấy Token bằng tay. Hãy để Express làm điều đó!

1. Khởi động Backend:
   ```bash
   cd server
   npm run dev
   ```
2. Mở trình duyệt và truy cập vào đường dẫn sau (Thay chữ cửa hàng của bạn vào):
   `http://localhost:3001/api/auth/install?shop=tên-cửa-hàng-của-bạn.myshopify.com`
3. Bấm **Install**. Hệ thống sẽ tự động chộp lấy `SHOPIFY_ACCESS_TOKEN` vĩnh viễn và lưu đè vào file `.env` của bạn.

---

## 📡 4. Đăng ký Webhook API-Driven

Sau khi Xác thực thành công ở Bước 3, hệ thống cần một đường dẫn Internet công khai để Shopify có thể gửi Webhook về (chứ không gửi về `localhost` được). 

1. Mở một terminal mới và chạy ngrok ở cổng Backend (mặc định 3001):
   ```bash
   ngrok http 3001
   ```
2. Copy đường dẫn chuyển tiếp có dạng `https://[mã].ngrok-free.app` trên giao diện ngrok.
3. Về lại terminal quản lý server, chạy lệnh cài đặt webhooks và truyền URL này vào:
   ```bash
   cd server
   npm run webhook:setup "https://ngrok-url-cua-ban.ngrok-free.app"
   ```
Script sẽ chọc vào Shopify GraphQL để đăng ký Tự Động **6 Webhook** (Quản lý Sản phẩm và Đơn hàng): `PRODUCTS_CREATE`, `PRODUCTS_UPDATE`, `PRODUCTS_DELETE`, `ORDERS_CREATE`, `ORDERS_UPDATED`, `ORDERS_CANCELLED`. Tín hiệu JSON từ Shopify sẽ tự bắn về App của chúng ta mượt mà!

---

## ▶️ 5. Trải nghiệm hệ thống

Bật cả 2 Terminal lên và tận hưởng sự mượt mà:

**Terminal 1 (Backend):**
```bash
cd server
npm run dev
```

**Terminal 2 (Frontend React):**
```bash
cd client
npm run dev
```

Mở trình duyệt: `http://localhost:3000` và trải nghiệm Đồng bộ hóa dữ liệu 2 chiều cực mạnh mẽ! Mọi chỉnh sửa trên giao diện React sẽ bắn thẳng lên Shopify qua GraphQL API. Mọi chỉnh sửa trên Shopify Admin sẽ ném ngược mã Webhook về lưu trong Local SQLite.
