# FlowForge Studio — Nền Tảng Team Agent, 6 Expert Case Blueprints & Orchestrator Kiểu n8n Cho Google Flow

**FlowForge Studio** là nền tảng full-stack (React 19 + Vite 6 + Tailwind v4 + `@xyflow/react` v12 + Hono + `node:sqlite` WAL + local FFmpeg 9.0.2) hỗ trợ bạn phối hợp đội ngũ 8 vai trò AI Agent sản xuất, kiểm duyệt và phân phối hàng loạt video liên kết hình ảnh & cốt truyện cho nhiều kênh truyền thông trên nền **Google Flow (`flow.google.com`)** và **Gemini / Vertex AI API chính thức (cập nhật T12/2026)**.

> Tài liệu vận hành chi tiết cho 8 vai trò Agent, 3 Human Gates, 5 khóa liên tục hình ảnh và 4 sổ cái nội dung xem tại **[`docs/AGENT_OPERATING_PLAYBOOK.md`](./docs/AGENT_OPERATING_PLAYBOOK.md)**.
>
> Báo cáo kiểm toán chuyên sâu 8 luồng logic, kiến trúc **Tier-1 Breakthrough** và lộ trình chiến lược **Tier-2 (V2 Roadmap)** xem tại **[`docs/DEEP_LOGIC_AUDIT_AND_BREAKTHROUGH_ROADMAP.md`](./docs/DEEP_LOGIC_AUDIT_AND_BREAKTHROUGH_ROADMAP.md)**.

### Điểm Nổi Bật Bản Nâng Cấp Tier-1 (Khép Kín Từ Ý Tưởng Đến Master Phát Sóng)
- **Precision Multi-Take NLE Finishing (`720p`/`1080p`):** So sánh Multi-Take A/B đồng bộ và chốt Winner (`selected_take_id`), cắt đầu/đuôi lỗi AI (`Auto-Trim Warp 0.4s/0.4s`) kèm tách lại `last_frame.png` sạch tại `trimEndSec - 0.08s`, nối cảnh `xfade`/`acrossfade` an toàn, đốt phụ đề tiếng Việt UTF-8 NFC qua `libass` (`.ass` preset `tiktok_bold`/`cinema_16_9`/`minimal`), đóng gói đủ `MasterVideo.mp4` + `MasterVideo_subtitled.mp4` + `subtitles.srt` + `subtitles.ass` trong `PublishKit.zip`.
- **Voiceover Tiếng Việt Gemini 3.8 TTS & Hậu Kỳ Âm Thanh Studio:** Hỗ trợ `gemini-3.8-flash-tts` / `gemini-3.8-flash-lite-tts` (giọng đơn hoặc hội thoại 2 nhân vật, tự bọc header RIFF WAV 44 byte cho luồng PCM 24kHz), tải lên VO/BGM cục bộ (≤ 50 MB), tùy chọn nhạc nền `lyria-3.5`, trộn `sidechaincompress` ducking và chuẩn âm lượng `-14 LUFS` (`loudnorm`).
- **3-Frame Bible-Anchored Vision QA & 1-Click Surgical Retake:** Tự động trích xuất 3 keyframe thật (`head`/`mid`/`tail`, `-fps_mode vfr`) đối chiếu trực tiếp ảnh chân dung Visual Bible và `last_frame.png` của shot trước bằng `gemini-3.8-flash` (hoặc chế độ Dry-Run trung thực `visionScored: false`), hỗ trợ nút 1 chạm **Áp dụng Retake Fix** làm sạch prompt (0 rò rỉ thuật ngữ) và đẩy SSE tức thì sang Chrome Side-Panel.
- **Side-Panel Continuity Chain (`v1.1.0`) & Trí Nhớ Tập N → Tập N+1:** Khóa hàng đợi theo `${runId}::${nodeId}` (hỗ trợ C3 dual-bridge), hiển thị Start Frame / Clean Last Frame + Lưu PNG + phân biệt `Shot Ref`/`Bible Fallback` + bộ đếm `3/3 Veo` vs `6/6 Omni` + **Khóa Shot (Nhiều Take A/B)**, tự động kế thừa `state_out_json.finalFramePath` từ Tập N sang Shot 1 của Tập N+1 trong `/autopilot`.

---

## 1. Kiến Trúc Tổng Thể & Nguyên Tắc An Toàn ToS (T12/2026)

FlowForge Studio vận hành theo cơ chế **Dual Engine** hợp pháp 100%, tuyệt đối không dùng script auto-click DOM hay extension móc cookie Google Flow:

- **Google Flow Companion Bridge (`flow.google.com`):** Đóng gói **`FlowProductionPack.zip`** (`manifest.json`, `shotlist.csv`, `prompts/`, `ingredients/`) để bạn thao tác trực tiếp trên Google Flow, sau đó theo dõi Watch-Folder cục bộ (`data/flow-inbox/` lọc `.crdownload`/`.part`/`.tmp`, debounce 750 ms) hoặc tải lên thủ công tại `/bridge`, tự động tách `last_frame.png` bằng `ffmpeg`.
- **Đường A — Gemini Developer API (`GEMINI_API_KEY`, AI Studio Paid Tier):** Chạy `gemini-omni-1.2-flash` qua Interactions API (hỗ trợ tối đa 6 ảnh ref + **Standalone Video Upscaling** `360p → 1080p/4K` giữ nguyên chuyển động), dòng ảnh Nano Banana 3 bậc (`nano-banana-2.1`, `gemini-3.1-flash-image`, `gemini-3-pro-image`), nhạc **Lyria 3.5** (sạch Content ID) và giọng đọc **Gemini 3.8 TTS** tiếng Việt.
- **Đường B — Vertex AI GA (`VERTEX_API_KEY` Express Mode hoặc GCP Project/ADC):** Chạy `veo-3.1-lite-generate-001`, `veo-3.1-fast-generate-001` và `veo-3.1-generate-001`. *(Lưu ý: toàn bộ `veo-3.1-*-preview` trên Gemini Developer API đã ngừng hoạt động từ 22/10/2026 và `imagen-4` ngừng từ 17/08/2026.)*
- **Chế độ Dry-Run + FFmpeg Local trung thực:** Chạy trải nghiệm trọn vòng ngay lập tức trên Windows không cần dán API key; mọi giới hạn Dry-Run đều minh bạch (YouTube URL ở Module `#14` khóa `Live-Only`, Continuity QA ở `/bridge` chạy `ffprobe` thật và chấm tay 5 trục — không tự bịa điểm Vision).

### 7 Màn Hình Chính Trong Web App

| Tuyến đường | Chức năng chính |
| :--- | :--- |
| **`/cases`** *(Trang chủ)* | Thư viện 6 Pure Case Blueprints, **Smart Case Advisor Wizard** (5 câu hỏi), **Unit-Economics Simulator** (thanh trượt Re-roll `1.5x–3.5x`, so sánh 2 đường Pass-2 của C4), nút gắn Upstream Module `#14` và hộp cảnh báo 3 NO-GO Traps. |
| **`/studio`** | Canvas kéo-thả kiểu n8n (`@xyflow/react` v12 + `@dagrejs/dagre` Auto-Layout + Kahn Cycle Validator), 15 Custom Nodes, Dynamic Launch Form, Batch Fan-Out, Live SSE Inspector, Prompt Auto-Repair Diff, Retry-from-Node và xuất `n8n-workflow.json` riêng cho từng Case. |
| **`/channels`** | Cây `Channel → Series → Episodes`, **Episode State Graph Diff** (`state_in` vs `state_out`), **3-Second Hook Doctor** (chấm 0–100 + 4 biến thể A/B Apply), bảng **Post-Mortem Tuning** từ tập trước và kiểm Anti-Slop Jaccard N-gram. |
| **`/bible`** | Kho Visual Bible xuyên dự án (`character`, `location`, `prop`, `product_plate` C3), bộ đếm trần reference (3 ảnh Veo / 6 ảnh Omni), và **2x2 / 3x3 Contact Sheet Builder + Local FFmpeg Auto Grid-Slicer**. |
| **`/bridge`** | Hàng đợi `paused_human` đồng bộ thời gian thực qua SSE (`/api/bridge/stream`), so sánh **Multi-Take A/B** & chọn Winner, **AI Warp Trimmer** (tách `last_frame.png` sạch), **3-Frame Vision QA + 1-Click Surgical Retake**, **NLE Finishing Studio** (Gemini 3.8 TTS / Upload VO+BGM, `-14 LUFS`, burn-in `.ass` `720p`/`1080p`), tải `FlowProductionPack.zip`, quét thư mục thủ công và `Approve & Resume DAG`. |
| **`/distribution`** | Trình phát HTML5 `<video controls>` (HTTP Range 206 streaming) chuyển đổi bản sạch vs bản burn-in `.ass`, tải `.srt`/`.ass` và `PublishKit.zip`, kiểm tuân thủ YT `private` / FTC / Same-Platform Duplicate / **VN Flow UI Watermark tự động** (`detectEpisodeFlowUiWatermarkRisk`), bảng **Cost & VN Watermark Ledger**, và form **Post-Mortem Analytics Loop**. |
| **`/settings`** | Cấu hình tách biệt `GEMINI_API_KEY` (Đường A) & `VERTEX_API_KEY`/GCP (Đường B) lưu cục bộ tại `data/secrets.local.json` (gitignored, luôn mask khi trả về UI), chính sách Watermark VN, chẩn đoán `ffmpeg` / `node:sqlite` WAL và Reset/Reseed dữ liệu mẫu. |

---

## 2. Ma Trận 6 Pure Expert Case Blueprints (+ Upstream Module `#14` & 3 Bẫy NO-GO)

Mỗi bài toán là một Blueprint độc lập (6–11 node, cấu trúc DAG riêng biệt, xuất `n8n-workflow.json` riêng):

| Case | Tên & Bài Toán Phù Hợp | Topology DAG Độc Lập | Stack Google 2026 & Cơ Chế Chốt | Rào Chắn Kỹ Thuật & Pháp Lý | Chi Phí Thực Tế |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **C1** | **`audio_first_doc`** *(Tài liệu / Lịch sử không lộ mặt)* | **8 node tuyến tính:** `Trigger → Script → TTS+BGM TRƯỚC → Shot Director → Video Gen → FFmpeg+SRT → G3 → Publish` | `Gemini 3.8 TTS` + `Lyria 3.5` → `veo-3.1-lite-generate-001` / `omni-1.2-flash` | Khóa `voiceover_first` (bảo toàn 6 thanh điệu TV, cấm mấp máy môi), Anti-Slop N-gram, YT `private` | **`$8–$12` / tập 60s** |
| **C2** | **`serialized_micro_drama`** *(Phim ngắn nhiều tập)* | **11 node Stateful + Hybrid QA:** `Trigger → Bible+State[N-1] → Script+Delta → Contact Sheet → Shot Director → Flow Bridge → Critic QA (pass \| escalate→G2) → FFmpeg → Compliance → Publish+Commit State[N]` | `nano-banana-2.1` Contact Sheet 2x2 + `ffmpeg crop` + `omni-1.2-flash` (6 refs) / Flow Bridge | Cấm gộp `referenceImages + lastFrame` trên Veo; chặn `extend > 2`; chỉ commit `State[N]` sau Gate 3 | **`$12–$23` / tập 60s** |
| **C3** | **`ugc_hook_matrix`** *(Quảng cáo sản phẩm UGC)* | **8 node song song `N×1×M`:** `Trigger → Split → [Gen N Hooks \|\| Product KF → Gen 1 Body] → FFmpeg Matrix → FTC Gate → Publish` | `gemini-3.1-flash-image` (`$0.067`/1K) + `omni-1.2-flash` / `veo-3.1-fast` + FFmpeg Matrix | **FTC 16 CFR Part 465**: cấm Fake First-Person Testimonial, ép `honest_product_demo`, tách 2 nhãn (`#Ad`/`brand_content_toggle` + `is_aigc`), luật *Zero-Redescription* & cấm xoay 360° nhanh | **`$7–$12` / 10 biến thể ad 20s** *(tiết kiệm >70%)* |
| **C4** | **`proxy_to_master_previz`** *(Hollywood Two-Pass)* | **9 node 2 pha:** `Trigger → Script → Director → Pass 1 Proxy 360p → Animatic → Director Cut → Pass 2 Master → Final → Publish` | Pass 1: Omni 360p (`$0.023/s`). Pass 2A: **Omni Standalone Upscaling (`~1.0x`)** hoặc Pass 2B: **Cross-Model Veo Keyframe Re-render (`1.5x`)** | Không dùng bản Flow UI có visible watermark tại VN làm Master; minh bạch hệ số re-roll `1.0x` vs `1.5x` | **`$11–$20` / phút 1080p–4K** *(giảm 60–70%)* |
| **C5** | **`repurpose_multilang_hub`** *(Tái chế 9:16 & Đa ngôn ngữ)* | **6 node Zero-Video-Gen:** `Trigger (Master) → [Center-Safe 9:16 Slicer \|\| Multi-Lang Cultural Dub] → Duplicate Guard → G3 → Multi-Region Publish` | **0 lệnh Veo/Omni!** Local `ffmpeg crop` + Audio Track Swap + `Gemini 3.8 TTS` | Cảnh báo nếu Master thiếu `center_safe_framing` hoặc dùng `native_dialogue_hero`; **Same-Platform Duplicate Guard** (1 ngôn ngữ = 1 kênh vùng) | **`<$0.50` / tập** *(3 Shorts + 1 ngôn ngữ)* |
| **C6** | **`beat_sync_trailer`** *(Trailer / MV khớp nhịp BPM)* | **8 node Music-First:** `Trigger → Lyria 3.5 + Beat-Bar Grid → Paired Keyframes → Director (muted) → First/Last Frame Gen → Beat Concat → G3 → Publish` | `Lyria 3.5` (`$0.08`) + Beat Grid (`60/bpm×4`) + `ebur128` + Veo First/Last Frame | Cấm kẹp `referenceImages` vào `first_last_frame`; tắt nhạc nền trong prompt video | **`$6–$15` / trailer 45–60s** |
| **`#14`** | **Upstream Module `#14`** *(Gắn đầu C1/C2/C3/C6)* | `reference_video_analyzer → Gate 1 (Fact-Check & Originality ≥75%)` | **MP4 local:** `ffprobe` + `ffmpeg select='gt(scene,0.35)'` thật. **YouTube URL:** khóa `Live-Only` | Cấm auto-RSS newsjacking không kiểm duyệt; không mock giả YouTube URL | **`<$0.05` / clip** *(Live)* |

**3 Bẫy Workflow Clickbait bị gắn nhãn NO-GO ngay trên `/cases`:**
1. *Auto-RSS Newsjacking không qua Human Fact-Check* (tin giả, bản quyền báo chí, khóa kênh).
2. *AI Avatar đóng giả chuyên gia YMYL (y tế/tài chính/pháp lý) hoặc kể trải nghiệm Testimonial giả* (phạt FTC `>$50,000`/vi phạm).
3. *Render 100% Veo Standard 4K ngay từ nháp đầu cho video dài* (`$60–$127`/phút).

---

## 3. Bảng Giá & Lưu Ý Visible Watermark Tại Việt Nam (T12/2026)

| Hạng mục | Đường API / Gói | Đơn giá T12/2026 | Ghi chú quan trọng |
| :--- | :--- | :--- | :--- |
| **Gemini Omni 1.2 Flash** | AI Studio (`GEMINI_API_KEY`) | `360p`: `$0.023/s` · `720p`: `$0.070/s` · `1080p`: `$0.104/s` · `4K`: `$0.209/s` | Tối đa 6 ảnh ref; Standalone Upscaling `~1.0x` |
| **Vertex AI Veo 3.1 GA** | Vertex AI (`VERTEX_API_KEY` / ADC) | Lite: `$0.05/s` (720p) / `$0.08/s` (1080p) · Fast: `$0.10–$0.12/s` · Std: `$0.40/s` (`4K`: `$0.60/s`) | Lite không có Extend/4K; nhảy chéo Pha 2 tính `1.5x` |
| **Nano Banana Images** | AI Studio (`GEMINI_API_KEY`) | `2.1`/`3.1-flash-lite`: `$0.0336`/1K · `3.1-flash`: `$0.067`/1K · `3-pro`: `$0.134`/1K | Batch API giảm `-50%`; Contact Sheet 2x2 tiết kiệm `4x` |
| **Lyria 3.5 & Gemini 3.8 TTS** | AI Studio (`GEMINI_API_KEY`) | Lyria: `$0.08`/bài · TTS: `$9`/1M audio tokens (`~$0.022`/phút TV) | Nhạc sạch Content ID, giữ chuẩn 6 thanh điệu TV |
| **Google Flow UI (VN)** | Free / Plus / Pro / Ultra 5x / Ultra 20x | `50 cr/ngày` đến `25,000 cr/tháng` (không cộng dồn) | **Cảnh báo VN:** Flow UI có thể khóa cứng visible watermark ngay cả Ultra 20x — chỉ API chính thức đảm bảo xuất thương mại sạch visible watermark (giữ SynthID ẩn) |

---

## 4. Cài Đặt & Chạy Trong 1 Lệnh Trên Windows

### Yêu cầu môi trường
- **Node.js `>= 22.5`** (đã kiểm chứng trên Node `v24.12.0` — dùng `node:sqlite` built-in, không cần cài C++ Build Tools / `node-gyp`).
- **pnpm `>= 9`** (`pnpm -v`).
- **FFmpeg & FFprobe** nằm trong `PATH` (đã kiểm chứng trên FFmpeg `9.0.2`).

### Chạy môi trường phát triển (Hono API `:3001` + Vite `:5173`)

```powershell
pnpm install
pnpm dev
```

Mở trình duyệt tại **`http://127.0.0.1:5173`** (Vite tự proxy toàn bộ `/api/*` sang Hono `http://127.0.0.1:3001`).
Cơ sở dữ liệu SQLite WAL tại `data/flowforge.sqlite` sẽ tự khởi tạo và nạp sẵn 2 kênh mẫu tiếng Việt (**Sài Gòn 2099** và **Sử Việt Điện Ảnh**), Visual Bible, 4 tập mẫu và 3 workflow khởi tạo sẵn từ Case C1, C2, C3.

### Chạy bản Production Build (1 tiến trình đơn trên `:3001`)

```powershell
pnpm build
pnpm start
```

Mở trình duyệt tại **`http://127.0.0.1:3001`**.

---

## 5. Cấu Hình Tách Biệt AI Studio (`GEMINI_API_KEY`) & Vertex AI (`VERTEX_API_KEY`)

Bạn có thể dán key trực tiếp trong màn hình **`/settings`** (lưu cục bộ tại `data/secrets.local.json`, đã nằm trong `.gitignore` và luôn hiển thị bản mask trên UI) hoặc sao chép `.env.example` thành `.env`:

```env
# Đường A — Gemini Developer API (AI Studio Paid Tier):
# Dùng cho gemini-omni-1.2-flash, Nano Banana, Lyria 3.5, Gemini 3.8 TTS, Vision QA và YouTube URL Live-Only (#14).
GEMINI_API_KEY=

# Đường B — Vertex AI GA (Express Mode hoặc GCP Project):
# Dùng cho veo-3.1-lite-generate-001, veo-3.1-fast-generate-001, veo-3.1-generate-001.
VERTEX_API_KEY=
VERTEX_PROJECT_ID=
VERTEX_LOCATION=us-central1
```

---

## 6. Chrome MV3 Side-Panel Companion (30 Giây Cài Đặt), Flow Importer & n8n Wait-Webhook

### Cài đặt nhanh Chrome MV3 Side-Panel Companion (`extension/` — 100% An Toàn ToS)
Extension **FlowForge Companion** hoạt động hoàn toàn ở chế độ hỗ trợ thủ công (**KHÔNG** tự bấm nút Generate/Download, **KHÔNG** chạm CAPTCHA hay cookie, **KHÔNG** gọi API riêng tư):
1. Khởi chạy FlowForge Studio (`pnpm dev` hoặc `pnpm start` trên `http://127.0.0.1:3001`).
2. Mở Chrome → truy cập `chrome://extensions` → bật **Developer mode** → bấm **Load unpacked** → chọn thư mục **`d:\google-flow\extension`** (không cần build).
3. Mở **`/settings`** trong FlowForge Studio → mục **Chrome Extension Pairing** → bấm **Reveal Token** để sao chép mã 256-bit `X-FlowForge-Ext-Token`.
4. Mở Google Flow (`https://flow.google`, `https://flow.google.com` hoặc `https://labs.google/fx/tools/flow`), bấm biểu tượng **FlowForge Companion** trên thanh công cụ để mở Side Panel → dán Pairing Token → hệ thống tự ghim (`pairedExtensionId`) và hiển thị trạng thái **Connected**.
5. Khi workflow tạm dừng tại node **Google Flow Operation Node**:
   - Bấm **Fill Prompt into Flow** (hoặc fallback Copy → `Ctrl+V`), sao chép hoặc **Lưu PNG** cho ảnh Ingredient (`Shot Ref` / `Bible Fallback`, giới hạn `3/3 Veo` vs `6/6 Omni`) và `last_frame.png` sạch của shot trước (hoặc Closing Hero Frame từ Tập N).
   - Bật **Arm Auto-Catch** (và tuỳ chọn **Khóa Shot — Nhiều Take A/B** nếu muốn quay nhiều biến thể cho cùng 1 cảnh) trước khi tải video từ Google Flow — extension tự bắt file tải xong trong thư mục Downloads cho phép, hỗ trợ **1-Click Undo**, **Chọn Winner**, **Cắt Warp 0.4s**, **Áp dụng Retake Fix**, **Approve** và **Resume DAG** ngay trong Side Panel (`http://127.0.0.1:3001/*` và `http://localhost:3001/*`).

### Nhập clip Google Flow sẵn có (Takeout ZIP / Folder / Multi-Clip)
- **Takeout ZIP (`POST /api/bridge/import/takeout-zip`):** Nhập trực tiếp gói `Takeout/Google Flow/` (≤ 250 MB, chống Zip-Slip/symlink/Zip-Bomb bằng `yauzl` streaming), tự động đọc `projects.json`, `scenes.json`, sidecar `*.json` + `ffprobe` + trích xuất `last_frame.png`.
- **Multi-Clip / Browser Folder (`POST /api/bridge/import/upload-clips`):** Chọn nhiều file hoặc cả thư mục Windows bất kỳ bằng `<input webkitdirectory multiple />`.
- **Allowlisted Local Folder (`POST /api/bridge/import/folder`):** Quét trực tiếp thư mục nằm trong vùng cho phép (`data/flow-inbox/`, `data/imports/`, hoặc `allowedDownloadsDir` đã cấu hình).

### Vòng lặp n8n Wait-Webhook (`$execution.resumeUrl`) & Import `n8n-workflow.json`
1. Mở một workflow bất kỳ ở `/studio` và bấm **Export n8n JSON** (hoặc gọi `GET /api/workflows/:id/export-n8n?download=1`).
2. File JSON xuất ra gồm **`nodeCount + bridgeEnqueueNodeCount + 2` Sticky Notes**, dùng UUID v4, `settings.executionOrder = "v1"`, nhánh 2 đầu `main: [[pass], [escalate]]` cho node `if`.
3. Trước mỗi node **`flow_bridge_handoff`**, bộ xuất tự động chèn một node chuyên biệt **`FlowBridge Enqueue`** (`HTTP Request` gọi `POST http://127.0.0.1:3001/api/bridge/n8n/enqueue` kèm `={{ $execution.resumeUrl }}` và `={{ $execution.id }}`) mà **không ghi đè** URL/hành động của node tiền nhiệm (như `c4_shot_director` hay `c4_director_cut`), còn node **`flow_bridge_handoff`** xuất thành `n8n-nodes-base.wait` (bỏ `options.webhookSuffix` để nhận callback trực tiếp từ `$execution.resumeUrl`).
4. Khi bạn bấm **Approve & Resume** trên Chrome Side Panel hoặc `/bridge`, FlowForge Studio tự động POST danh sách take + `lastFrameUrl` về `n8nResumeUrl` (được bảo vệ SSRF chỉ cho phép loopback hoặc host `n8nWebhookUrl` đã cấu hình) để đánh thức luồng n8n chạy tiếp.
5. **Lưu ý n8n Self-Hosted vs n8n Cloud:** Các bước chạy local FFmpeg (`n8n-nodes-base.executeCommand`) **chỉ hoạt động trên n8n Self-Hosted** có cài sẵn `ffmpeg` trong `PATH` (n8n Cloud không hỗ trợ node `executeCommand`).

---

## 7. Kiểm Thử Nghiệm Thu (Automated Verification)

```powershell
pnpm typecheck   # Kiểm tra TypeScript strict (tsc --noEmit) trên shared/, server/, client/, tests/
pnpm test        # Chạy toàn bộ 8 bộ Vitest (DAG WAL restart + mutex, 6 Cases + n8n Enqueue, Veo/FTC validators, FFmpeg 9.0.2 thật, E2E Hono API, Extension Security + Takeout/Folder Importer, AI Autopilot, và Tier-1 NLE Finishing / Gemini PCM-WAV / 3-Frame Vision QA / Ep N+1 Continuity)
pnpm build       # Build Vite production bundle + kiểm tra TypeScript
```

Toàn bộ dữ liệu runtime (`data/*.sqlite*`, `data/secrets.local.json`, `data/artifacts/`, `data/flow-inbox/`, `data/imports/`) đã được loại trừ an toàn trong `.gitignore`.
