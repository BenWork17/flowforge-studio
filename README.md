# FlowForge Studio — Nền Tảng Team Agent, 6 Expert Case Blueprints & Orchestrator Kiểu n8n Cho Google Flow

**FlowForge Studio** là nền tảng full-stack (React 19 + Vite 6 + Tailwind v4 + `@xyflow/react` v12 + Hono + `node:sqlite` WAL + local FFmpeg 9.0.2) hỗ trợ bạn phối hợp đội ngũ 8 vai trò AI Agent sản xuất, kiểm duyệt và phân phối hàng loạt video liên kết hình ảnh & cốt truyện cho nhiều kênh truyền thông trên nền **Google Flow (`flow.google.com`)** và **Gemini / Vertex AI API chính thức (cập nhật T12/2026)**.

> Tài liệu vận hành chi tiết cho 8 vai trò Agent, 3 Human Gates, 5 khóa liên tục hình ảnh và 4 sổ cái nội dung xem tại **[`docs/AGENT_OPERATING_PLAYBOOK.md`](./docs/AGENT_OPERATING_PLAYBOOK.md)**.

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
| **`/bridge`** | Hàng đợi `paused_human` bền vững qua restart server SQLite WAL, tải `FlowProductionPack.zip`, 1-Click Copy Prompt, tạo clip mẫu FFmpeg local hoặc nạp từ Watch-Folder, xem `last_frame.png`, **Honest Continuity Auditor** và `Approve & Resume DAG`. |
| **`/distribution`** | Trình phát HTML5 `<video controls>` (HTTP Range 206) phát `MasterVideo.mp4` ghép thật bằng FFmpeg, tải `.srt` và `PublishKit.zip`, kiểm tuân thủ YT `private` / FTC / Same-Platform Duplicate, bảng **Cost & VN Watermark Ledger**, và form **Post-Mortem Analytics Loop**. |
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

## 6. Hướng Dẫn Dùng Google Flow Companion Bridge & Import `n8n-workflow.json`

### Quy trình Google Flow Companion Bridge (`/bridge`)
1. Chạy Case **C2** ở `/studio` — workflow sẽ tự lưu checkpoint vào SQLite WAL và tạm dừng tại node **`flow_bridge_handoff`** (an toàn kể cả khi bạn tắt và khởi động lại server).
2. Vào màn hình **`/bridge`**, bấm tải **`FlowProductionPack.zip`** và copy nhanh prompt từng shot để thao tác thủ công tại `https://flow.google.com`.
3. Thả file `.mp4` tải về vào thư mục **`data/flow-inbox/`** (hoặc tải trực tiếp / bấm **"Tạo clip mẫu bằng FFmpeg local"** để kiểm thử ngay không tốn credit).
4. Xem ảnh **`last_frame.png`** trích xuất thật bằng FFmpeg, chấm Continuity Rubric 5 trục (hoặc bật Gemini Vision khi có `GEMINI_API_KEY`), rồi bấm **`Approve & Resume DAG`** để ghép **`MasterVideo.mp4`** phát trực tiếp tại `/distribution`.

### Import `n8n-workflow.json` Theo Từng Case
1. Mở một workflow bất kỳ ở `/studio` và bấm **Export n8n JSON** (hoặc gọi `GET /api/workflows/:id/export-n8n?download=1`).
2. File JSON xuất ra chỉ chứa đúng **6–11 node** của Case đang mở, dùng UUID v4, `settings.executionOrder = "v1"`, nhánh 2 đầu `main: [[pass], [escalate]]` cho node `if`, kèm 2 **Sticky Notes** hướng dẫn re-bind credentials.
3. **Lưu ý quan trọng về n8n Self-Hosted vs n8n Cloud:** Các bước chạy local FFmpeg (`n8n-nodes-base.executeCommand`) **chỉ hoạt động trên n8n Self-Hosted** có cài sẵn `ffmpeg` trong `PATH` (n8n Cloud không hỗ trợ node `executeCommand`; nếu dùng n8n Cloud hãy đổi các node này sang `HTTP Request` gọi về máy chủ FlowForge Studio cục bộ).

---

## 7. Kiểm Thử Nghiệm Thu (Automated Verification)

```powershell
pnpm typecheck   # Kiểm tra TypeScript strict (tsc --noEmit) trên shared/, server/, client/, tests/
pnpm test        # Chạy toàn bộ 5 bộ Vitest (24 tests: DAG WAL restart, 6 Cases + n8n, Veo/FTC validators, FFmpeg 9.0.2 thật, E2E Hono API)
pnpm build       # Build Vite production bundle + kiểm tra TypeScript
```

Toàn bộ dữ liệu runtime (`data/*.sqlite*`, `data/secrets.local.json`, `data/artifacts/`, `data/flow-inbox/`) đã được loại trừ an toàn trong `.gitignore`.
