# FlowForge Companion — Chrome MV3 Side-Panel Extension (ToS-Safe)

Tiện ích mở rộng **Side Panel không cần bước build** (Zero-Build Vanilla JS/HTML/CSS) giúp đồng bộ 2 chiều giữa **FlowForge Studio** cục bộ (`http://127.0.0.1:3001` hoặc `http://localhost:3001`) và **Google Flow** (`flow.google`, `flow.google.com`, `labs.google/fx/tools/flow*`, `labs.google/fx/*/tools/flow*`) hoàn toàn **an toàn theo ToS**:

- **100% ToS-Safe:** Không bao giờ tự bấm nút Generate/Download, không chạm CAPTCHA, không đọc cookie/auth của Google, không gọi API nội bộ không chính thức.
- **1-Click Điền Prompt (Slate/Lexical Hardened):** Điền prompt đã biên dịch vào ô nhập của Google Flow (hỗ trợ Shadow DOM + Slate/Lexical với cơ chế xác minh độ dài + đầu/cuối sau ~120ms + `InputEvent`, tự fallback sang clipboard `Ctrl+V` nếu trình soạn thảo từ chối nhập lập trình).
- **Visual Continuity Chain & Flow Action Recipe (T1-4):**
  - Tự nhận diện chế độ Google Flow (*Ingredients to Video*, *Frames to Video*, *Extend*, *Text to Video*) kèm cảnh báo giới hạn ảnh tham chiếu **Veo (tối đa 3 ảnh) vs Omni (tối đa 6 ảnh)**.
  - Thẻ **Start Frame · Chuỗi liên tục**: ưu tiên `startFrameUrl` (hỗ trợ mang **Closing Hero Frame Tập N → Tập N+1**) rồi tới `last_frame.png` sạch của shot trước, kèm nút **Copy PNG** (`Ctrl+V`) và **Lưu PNG** (`chrome.downloads.download`) chỉ với 1 bấm.
  - Dải **Visual Bible Ingredients**: hiện thumbnail, tên tiếng Việt, nhãn **`Shot Ref`** vs **`Bible Fallback`**, cùng 3 nút 1 chạm: **Copy Token (`promptToken`)**, **Copy PNG**, **Lưu PNG**.
- **Composite Dual-Bridge Keying (`runId::nodeId`):** Phân tách rõ từng điểm dừng Google Flow trên cùng một Run (ví dụ **C3 Hooks Bridge** và **Body Bridge**) theo định dạng `Series / Episode — Node Label`.
- **Multi-Take A/B, Khóa Shot & Inline Vision QA (P1-2):**
  - Công tắc **🔒 Khóa Shot (Nhiều Take A/B)**: giữ Auto-Catch ở nguyên shot hiện tại (không tự chuyển sang shot kế tiếp) để bạn sinh 2–3 take so sánh A/B.
  - Dải **Takes (`v1`, `v2`, `v3`)** ngay trong Side Panel: hiển thị nhãn **★ Winner**, nút **Chọn làm Winner**, nút **✂ Cắt đầu/đuôi lỗi AI** (tự cắt warp đầu/đuôi và trích xuất lại `last_frame.png` sạch), cùng **Vision QA Verdict** + nút **🔄 Áp dụng Retake Fix** 1 chạm.
  - **Hoàn tác (Undo)** đồng bộ xóa `downloadId` khỏi bộ nhớ `ingestedDownloadIds` để bạn bắt hoặc gắn lại tệp tải xuống sạch sẽ.
  - Đồng bộ tức thì qua Live SSE cho toàn bộ sự kiện mới: `take_ingested`, `take_updated`, `take_audited`, `shot_retake_armed`, `queue_updated`, `run_resumed`.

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

1. Khởi động FlowForge Studio cục bộ (`http://127.0.0.1:3001` hoặc `http://localhost:3001`).
2. Mở trang **Cài đặt (`/settings`)** (hoặc **Cầu nối (`/bridge`)**) trong FlowForge Studio → bấm **Hiện Token (Reveal)** và sao chép chuỗi **Pairing Token (64 ký tự hex)**.
3. Dán token vào ô `X-FlowForge-Ext-Token` trên Side Panel (hỗ trợ cả `http://127.0.0.1:3001` và `http://localhost:3001`, khuyên dùng `127.0.0.1` trên Windows) → bấm **Kết nối & Kiểm tra Heartbeat**.
4. Nếu bạn muốn đổi trình duyệt hoặc cài lại extension, hãy bấm **Xoay vòng Token (Rotate)** hoặc **Hủy ghép nối (Unpair)** trong FlowForge `/settings`.

---

## Quy trình làm việc chuẩn với Google Flow

1. Chạy một Case trên FlowForge Studio ở chế độ **Google Flow Bridge** → hàng đợi shot xuất hiện tức thì trên Side Panel (Live SSE). Nếu dùng C3 (Hooks + Body), chọn đúng điểm cầu nối trong danh sách `Series / Episode — Node Label`.
2. Bấm **Mở Google Flow ↗** (`https://flow.google/`), chọn shot cần tạo trên Side Panel và bật **Auto-Catch** (bật thêm **🔒 Khóa Shot (Nhiều Take A/B)** nếu muốn quay nhiều take cho cùng một shot).
3. Xem **Flow Action Recipe** & cảnh báo **Veo (3) / Omni (6)**, bấm **Copy PNG** hoặc **Lưu PNG** cho **Start Frame / Last Frame sạch** và các **Visual Bible Ingredients** (`Shot Ref` / `Copy Token`), rồi bấm **Điền Prompt vào Google Flow**.
4. Kiểm tra thiết lập trên Google Flow và tự bấm **Tạo (Generate)** rồi **Tải xuống (Download)** khi có take ưng ý.
5. Side Panel tự động bắt tệp vừa tải, hiện preview `last_frame.png` + thông số `ffprobe` → bạn có thể bấm **Duyệt Winner**, **✂ Cắt đầu/đuôi lỗi AI**, **Áp dụng Retake Fix** (khi có kết quả Vision QA), **Hoàn tác**, **Đổi Shot**, hoặc **Tiếp tục DAG**.
6. Nếu Chrome lưu tệp tải xuống vào thư mục ngoài vùng mặc định (`Downloads`), mở FlowForge `/settings` để cấu hình **Allowed Downloads Folder** hoặc dùng ngăn **Bắt file vừa tải thủ công** ở cuối Side Panel.
