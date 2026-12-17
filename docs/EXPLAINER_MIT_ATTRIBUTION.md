# MIT Attribution & Clean-Room Architecture Notice — FlowForge 60fps Code Explainer Engine

Tài liệu này ghi nhận bản quyền nguồn mở **MIT License** cho các ý tưởng kiến trúc cốt lõi truyền cảm hứng cho động cơ **Explainer 60fps Studio** trong **FlowForge Studio**, đồng thời mô tả rõ ranh giới triển khai clean-room nội bộ.

---

## 1. Upstream Open-Source Attribution (MIT License)

FlowForge Studio trân trọng ghi nhận dự án mã nguồn mở:

- **Project:** `doorlessai/explainer-video`
- **Author / Copyright Holder:** Crazy Mei
- **Repository:** `https://github.com/doorlessai/explainer-video`
- **License:** MIT License

### Các khái niệm kiến trúc & phương pháp luận được truyền cảm hứng

1. **Deterministic Time-Indexed Rendering (`render(t)` / `window.seekTo(t)`):**
   - Nguyên lý dựng khung hình thuần hàm theo trục thời gian `t` giúp đảm bảo mỗi khung hình tại `frame / fps` là tất định (reproducible), dễ tua kiểm tra tức thì ở 60fps và xuất ra tệp HTML5 độc lập có thể capture chính xác bằng bất kỳ trình duyệt hoặc công cụ bên ngoài nào.
2. **8-Category YouTube Explainer Taxonomy & Visual Channel Archetypes:**
   - Hệ phân loại 8 nhóm chủ đề (*Product, Shorts, AI & Tech, Investigation, Business & Maps, Science & 3D, Mindset, Cinematic*) và ngôn ngữ đồ họa lấy cảm hứng từ các kênh kiến thức hàng đầu (*Vox / Johnny Harris, Kurzgesagt, ByteByteGo / Fireship, 3Blue1Brown / Reducible, Fern / LEMMiNO / MagnatesMedia, Ali Abdaal / Apple Keynote / UGC 9:16*).
3. **Readcheck Text-Collision & Readability QA Methodology:**
   - Phương pháp kiểm tra tự động trong không gian màn hình đối với các vùng văn bản trước khi xuất bản: phát hiện chữ chồng đè (`IoU`), cắt lẹm mép khung hình (`frame_clip`), cỡ chữ quá nhỏ (`tiny_text`) và tràn hộp bố cục (`overflow`).

---

## 2. Clean-Room Native Implementation in FlowForge Studio

Toàn bộ mã nguồn của **Explainer 60fps Studio** trong kho lưu trữ này (`shared/explainer.ts`, `server/services/explainer-service.ts`, `server/routes/explainer.ts`, `server/services/ffmpeg-service.ts`, và các thành phần UI dưới `client/src/components/explainer/`, `client/src/pages/ExplainerPage.tsx`, `client/src/lib/explainer-*.ts`) được xây dựng **clean-room hoàn toàn mới** để tích hợp trực tiếp vào kiến trúc Hybrid Studio của FlowForge:

- **Native Browser Canvas2D + React 19 + TypeScript:** Dựng 60fps trực tiếp trên trình duyệt với 6 bộ phong cách, 12 bộ dựng cảnh tất định và 24 mẫu khởi tạo, tận dụng font tiếng Việt chuẩn Unicode NFC của hệ điều hành (không mờ hay biến dạng chữ như mô hình video AI).
- **Zero Headless Browser or Python Overhead:** Không cài đặt `playwright-core`, Chromium đính kèm (~300 MB), `node-canvas` hay runtime Python; toàn bộ pipeline chạy thuần trên stack có sẵn của FlowForge (**React 19 + Vite 6 + Hono + `node:sqlite` + local FFmpeg 9.0.2**).
- **Local FFmpeg 9.0.2 Streaming Pipe & Hybrid Shot Bridge:** Hỗ trợ luồng MJPEG pipe 60fps trực tiếp sang H.264 `yuv420p` CFR (`start → chunk → finish`), WebM CFR transcode fallback, server-side preview, đốt phụ đề tiếng Việt `.ass` qua `libass`, hòa âm `-14 LUFS`, và gắn trực tiếp clip vào `render_takes` của tập phim Google Flow (`engine_track = 'code_explainer_60fps'`, `$0` phí API, `0` credit, `0` visible watermark, tự động trích xuất `last_frame.png` nối mạch sang Shot kế tiếp).
- **Standalone Export (`window.seekTo(t)`):** Cung cấp tính năng xuất 1 tệp `.html` tự chứa 100% (không phụ thuộc CDN bên ngoài) triển khai `window.seekTo(tSec)` và `window.EXPLAINER_META` kèm ghi nhận MIT.
- **Strict Content & Dependency Hygiene:** Tuyệt đối không kế thừa bất kỳ nội dung quảng bá liên kết bên thứ ba, lời chào bán dịch vụ ngoài hay phụ thuộc đám mây không cần thiết nào.

---

## 3. MIT License Notice (Upstream)

```text
MIT License

Copyright (c) Crazy Mei (doorlessai/explainer-video)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
