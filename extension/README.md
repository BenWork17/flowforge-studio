# FlowForge Companion — Chrome MV3 Side-Panel Extension (ToS-Safe)

Tiện ích mở rộng **Side Panel không cần bước build** (Zero-Build Vanilla JS/HTML/CSS) giúp đồng bộ 2 chiều giữa **FlowForge Studio** cục bộ (`http://127.0.0.1:3001`) và **Google Flow** (`flow.google`, `flow.google.com`, `labs.google/fx/*`) hoàn toàn **an toàn theo ToS**:

- **100% ToS-Safe:** Không bao giờ tự bấm nút Generate/Download, không chạm CAPTCHA, không đọc cookie/auth của Google, không gọi API nội bộ không chính thức.
- **1-Click Điền Prompt & Copy ảnh PNG:** Điền prompt đã biên dịch vào ô nhập của Google Flow (hỗ trợ Shadow DOM + trình soạn thảo rich text, tự fallback sang clipboard `Ctrl+V` nếu DOM đổi) và copy **Ingredients / `last_frame.png`** của shot trước chỉ với 1 bấm.
- **Dual-Gate Armed Auto-Catch:** Bật **Auto-Catch** (tự tắt sau 30 phút) cho shot đang làm → khi bạn tải video (`.mp4`, `.webm`, `.mov`, `.gif`) từ Google Flow xuống máy, extension tự gửi đường dẫn tệp về FlowForge Studio để kiểm tra `ffprobe`, trích xuất `last_frame.png`, tự chuyển sang shot kế tiếp và cho phép **Duyệt / Hoàn tác / Đổi Shot / Tiếp tục DAG** ngay trên Side Panel.

---

## Cài đặt nhanh trong 30 giây (Chrome / Edge / Brave)

1. Mở trình duyệt và truy cập:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
2. Bật công tắc **Chế độ dành cho nhà phát triển (Developer mode)** ở góc trên bên phải.
3. Bấm **Tải tiện ích đã giải nén (Load unpacked)** và chọn đúng thư mục:
   ```text
   d:\google-flow\extension
   ```
4. Ghim biểu tượng **FlowForge Companion** (màu cam `#FF5A1F`) lên thanh công cụ trình duyệt, sau đó bấm vào biểu tượng để mở **Side Panel**.

---

## Ghép nối với FlowForge Studio

1. Khởi động FlowForge Studio cục bộ (`http://127.0.0.1:3001`).
2. Mở trang **Cài đặt (`/settings`)** (hoặc **Cầu nối (`/bridge`)**) trong FlowForge Studio → bấm **Hiện Token (Reveal)** và sao chép chuỗi **Pairing Token (64 ký tự hex)**.
3. Dán token vào ô `X-FlowForge-Ext-Token` trên Side Panel (giữ nguyên địa chỉ `http://127.0.0.1:3001` để tránh lỗi IPv6 `::1` trên Windows) → bấm **Kết nối & Kiểm tra Heartbeat**.
4. Nếu bạn muốn đổi trình duyệt hoặc cài lại extension, hãy bấm **Xoay vòng Token (Rotate)** hoặc **Hủy ghép nối (Unpair)** trong FlowForge `/settings`.

---

## Quy trình làm việc chuẩn với Google Flow

1. Chạy một Case trên FlowForge Studio ở chế độ **Google Flow Bridge** → hàng đợi shot xuất hiện tức thì trên Side Panel (Live SSE).
2. Bấm **Mở Google Flow ↗** (`https://flow.google/`), chọn shot cần tạo trên Side Panel và bật **Auto-Catch**.
3. Bấm **Điền Prompt vào Google Flow** (và bấm **Copy ảnh PNG** cho Ingredients / Last Frame nếu dùng chế độ Ingredients hoặc Frames).
4. Kiểm tra thiết lập trên Google Flow và tự bấm **Tạo (Generate)** rồi **Tải xuống (Download)** khi có take ưng ý.
5. Side Panel tự động bắt tệp vừa tải, hiện preview `last_frame.png` + thông số `ffprobe` → bạn có thể bấm **Duyệt Take**, **Hoàn tác**, **Đổi Shot**, hoặc **Tiếp tục DAG**.
6. Nếu Chrome lưu tệp tải xuống vào thư mục ngoài vùng mặc định (`Downloads`), mở FlowForge `/settings` để cấu hình **Allowed Downloads Folder** hoặc dùng ngăn **Bắt file vừa tải thủ công** ở cuối Side Panel.
