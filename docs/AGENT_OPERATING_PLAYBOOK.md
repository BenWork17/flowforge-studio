# Playbook Vận Hành Team Agent & 6 Expert Case Workflows — FlowForge Studio (Cập Nhật T12/2026)

Tài liệu này quy định kiến trúc phối hợp **8 vai trò AI Agent**, **3 Human Gates**, **5 khóa liên tục hình ảnh**, **4 sổ cái liên tục nội dung**, quy trình vận hành cho **6 Pure Expert Case Blueprints (`C1–C6`)**, công thức kiểm soát chi phí **Draft Cheap → Master Selectively**, và bộ tiêu chuẩn tuân thủ pháp lý/nền tảng năm 2026 cho studio sản xuất video đa kênh trên nền Google Flow + Gemini/Vertex API.

---

## 1. Nguyên Tắc Kiến Trúc & Ranh Giới An Toàn ToS (T12/2026)

Hệ thống FlowForge Studio vận hành theo mô hình **Dual Engine** hợp pháp 100%, tuyệt đối không dùng script auto-click DOM hay extension trích xuất cookie của Google Flow (vi phạm điều khoản dịch vụ Google và dẫn đến nguy cơ khóa toàn bộ tài khoản Google).

### 1.1. Tách Bạch Ba Đường Thực Thi Video

1. **Google Flow Companion Bridge (`flow.google.com`):**
   - Xuất gói **`FlowProductionPack.zip`** gồm `manifest.json`, `shotlist.csv`, thư mục `prompts/` và `ingredients/`.
   - Nhân sự đạo diễn thao tác trực tiếp trên Google Flow (Scenebuilder, Insert/Remove, Camera Controls, Relighting) rồi thả file kết xuất vào Watch-Folder (`data/flow-inbox/`).
   - Hệ thống tự lọc file tải dở (`.crdownload`, `.part`, `.tmp`), chờ ổn định kích thước file (debounce 750 ms), tách `last_frame.png` bằng `ffmpeg`, và mở khóa bước QA tiếp theo.
2. **Đường A — Gemini Developer API (`GEMINI_API_KEY`, AI Studio Paid Tier):**
   - Chạy **`gemini-omni-1.2-flash`** qua **Interactions API (`client.interactions.create`)** hỗ trợ tối đa 6 ảnh reference, Multi-Turn Edit và **Standalone Video Upscaling (`360p → 1080p/4K`)** giữ nguyên chuyển động gốc.
   - Chạy dòng ảnh **Nano Banana** (`nano-banana-2.1` / `gemini-3.1-flash-lite-image`, `gemini-3.1-flash-image`, `gemini-3-pro-image`), nhạc **Lyria 3.5** (sạch Content ID) và giọng đọc **Gemini 3.8 TTS** tiếng Việt.
3. **Đường B — Vertex AI GA (`VERTEX_API_KEY` Express Mode hoặc GCP Project/ADC):**
   - Chạy họ model GA **`veo-3.1-lite-generate-001`**, **`veo-3.1-fast-generate-001`** và **`veo-3.1-generate-001`** qua `generate_videos()`.
   - **Lưu ý breaking changes cuối 2026:** Toàn bộ `veo-3.1-*-preview` trên Gemini Developer API đã ngừng hoạt động từ **22/10/2026** và `imagen-4` ngừng từ **17/08/2026**. Mọi lệnh gọi Veo bắt buộc đi qua Đường B (Vertex AI GA).

### 1.2. Nhịp Sản Xuất An Toàn Cho Kênh Dài Hạn

- Mức tần suất khuyến nghị để tránh bộ lọc **Inauthentic Content** của YouTube Partner Program (YPP) là **2–4 tập đầu tư/tuần/kênh**, có kiểm chứng dữ liệu và log kiểm duyệt con người đầy đủ ở Gate 1 và Gate 3.
- Bật nhãn AI Disclosure (`containsSyntheticMedia: true`) là điều kiện bắt buộc nhưng **không miễn nhiễm** khỏi nguy cơ tắt kiếm tiền nếu sản xuất hàng loạt theo template lặp lại.

---

## 2. Cơ Cấu 8 Vai Trò Agent & Hợp Đồng Artifact JSON

Mỗi Agent sở hữu một phạm vi đầu vào/đầu ra rõ ràng, truyền dữ liệu qua JSON có schema Zod kiểm soát và được lưu vết checkpoint trong SQLite WAL (`node_executions`).

| STT | Vai Trò Agent | Node Phụ Trách | Đầu Vào Chính | Artifact JSON Đầu Ra |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Showrunner / Channel Strategist** | `channel_series_trigger` | Channel brief, `next_episode_tuning_json`, Case Launch params | `channel_launch_context.json` |
| 2 | **Story & Continuity Architect** | `bible_state_loader`, `story_script_agent` | Visual Bible, `state_in` (`State[N-1]`), Upstream Shot-DNA (nếu có) | `episode_script.json`, `state_out_draft.json`, `hook_diagnosis.json` |
| 3 | **Visual Bible & Contact Sheet Designer** | `contact_sheet_keyframer` | Bible assets, style token, lighting lock, product plate | `contact_sheet_manifest.json` + ảnh PNG lưới & tile đã crop |
| 4 | **Prompt DNA & Shot Director** | `shot_prompt_director`, `audio_tts_bgm_engine` | Scene list, Audio/BPM timestamps, Bible asset IDs | `shotlist_prompt_dna.json` + báo cáo Pre-Flight Validator & Safety Diff |
| 5 | **Dual Generation Runner** | `api_video_generator`, `flow_bridge_handoff` | Shotlist đã pass validator, `retryPolicy` (`maxRetries <= 3`) | `render_takes_manifest.json` hoặc `FlowProductionPack.zip` |
| 6 | **Continuity & Quality Critic** | `continuity_critic_gate` | Render takes, `ffprobe` metadata, ảnh khóa Visual Bible | `continuity_audit.json` + quyết định nhánh xuôi dòng (`pass` / `escalate`) |
| 7 | **Post-Production Packager** | `postprod_ffmpeg_assembler`, `repurpose_localize_engine` | Approved takes, TTS/Lyria tracks, beat grid / matrix spec | `MasterVideo.mp4`, `.srt` tiếng Việt, script `.ps1` fallback, clips 9:16 |
| 8 | **Multi-Channel Distributor & Analytics Loop** | `compliance_packaging_gate`, `multi_channel_publisher` | Master assets, compliance flags, platform accounts, metrics thực tế | `distribution_job.json`, `PublishKit.zip`, `next_episode_tuning_json` |

### 2.1. Hợp Đồng Artifact JSON Cốt Lõi

#### A. Hợp đồng `EpisodeStateLedger` (`state_in` → `state_out`)

```json
{
  "episodeNumber": 2,
  "worldStateSummary": "Đội drone Vạn Tín khóa nhiệt hẻm Kênh Tẻ; Khang ném cầu EMP mở đường thoát 15 giây.",
  "characters": [
    {
      "name": "Linh",
      "location": "Nắp hầm kỹ thuật dẫn ra sông Sài Gòn",
      "wardrobe": "Áo khoác mưa trong suốt viền LED xanh ngọc (gấu áo ướt bùn)",
      "physicalCondition": "Vết trầy nhẹ trên mu bàn tay trái",
      "emotionalArc": "Chuyển từ hoảng loạn sang quyết đoán giải mã mã seri",
      "propsHeld": ["Chip ký ức K-09", "Máy đọc dữ liệu cầm tay"]
    }
  ],
  "activePlotThreads": [
    {
      "id": "pt_chip",
      "summary": "Mã seri chip K-09 trùng với cánh tay cơ khí của Khang",
      "status": "escalated"
    }
  ],
  "continuityFacts": [
    "Mưa đêm vẫn rơi dày, mặt nước phản chiếu ánh đèn xanh ngọc và hổ phách."
  ],
  "cliffhangerHook": "Cửa sắt trạm bơm dưới lòng sông tự động mở khi cảm biến quét trúng tay Khang."
}
```

#### B. Hợp đồng `ShotPromptDna` (Truyền vào Pre-Flight Validator trước khi render)

```json
{
  "subject": "Vietnamese woman Linh in translucent rain parka with cyan LED trim",
  "action": "Turns sharply in wet narrow alley as red searchlight sweeps behind her",
  "environment": "Neo-Saigon 2099 Kenh Te floating night market alley in steady rain",
  "camera": "dolly_in",
  "lighting": "Teal neon rim light contrasted with sweeping red spotlight",
  "styleToken": "Neo-Saigon cyberpunk rain-soaked realism, 35mm anamorphic film grain",
  "audioDirective": "Ambient tropical rain and distant drone hum only; no spoken dialogue or lip movement",
  "negativePrompt": "lip sync, talking mouth, watermark, garbled text, morphing fingers",
  "compiledPrompt": "35mm anamorphic dolly_in shot of Vietnamese woman Linh..."
}
```

#### C. Nguyên Tắc Acyclic DAG & Auto-Reroll Nội Bộ

- Đồ thị workflow bắt buộc **strictly acyclic** (kiểm soát bằng thuật toán Kahn Topological Sort ở cả thời điểm lưu đồ thị lẫn khi chạy run).
- Cơ chế thử lại (auto-reroll) khi shot lỗi kỹ thuật hoặc hỏng bố cục được chạy bằng **`retryPolicy` nội bộ** (`maxRetries <= 3`, kèm trần ngân sách `budgetCapUsd`), tuyệt đối không vẽ cạnh vòng ngược trên canvas.
- Khi `continuity_critic_gate` phát hiện drift vượt ngưỡng sau số lần retry cho phép, nhánh thứ hai (`escalate`) đi **xuôi dòng** vào `human_approval_gate` (Gate 2) để đạo diễn quyết định sửa prompt hoặc thay take trước khi hợp nhất lại vào `postprod_ffmpeg_assembler`.

---

## 3. Ba Human Gates & Quy Trình Ghi Audit Log

Mọi phê duyệt con người đều được ghi bền vững vào `episodes.human_audit_log_json` kèm tên người duyệt, thời điểm, checklist đã tick và ghi chú điều chỉnh.

### Gate 1 — Story, Fact-Check & Originality (`G1_STORY_FACT`)
- **Khi kích hoạt:** Bắt buộc khi gắn **Upstream Module `#14`** (phân tích nhịp cắt từ video tham chiếu), các kênh tài liệu lịch sử/kiến thức (C1), hoặc khi hệ thống báo cảnh báo Anti-Slop.
- **Tiêu chí duyệt:**
  1. Dữ liệu lịch sử, số liệu, tên riêng đã đối chiếu nguồn tin cậy (cấm tuyệt đối auto-RSS newsjacking).
  2. Độ nguyên bản nội dung **Originality ≥ 75%** so với tài liệu/clip tham chiếu và Jaccard 3-gram overlap **< 35%** so với 10 tập gần nhất trong SQLite.
  3. Không chứa tuyên bố YMYL (y tế, tài chính, pháp lý) hoặc giả mạo chuyên gia.
  4. Câu mở đầu 3 giây đầu đạt chuẩn **3-Second Hook Doctor** (`≤ 12` từ @ 140 wpm, có hành động ngay giây `0.0s` và open-loop giữ chân).

### Gate 2 — Visual Continuity & Director Cut (`G2_VISUAL_CONTINUITY` / `G2_DIRECTOR_CUT`)
- **Khi kích hoạt:**
  - Tại **Case C2**: khi `flow_bridge_handoff` chờ nhập take từ Google Flow hoặc khi `continuity_critic_gate` đẩy sang nhánh `escalate`.
  - Tại **Case C4**: ngay sau bước ghép **FFmpeg Animatic 360p** — chốt chính xác danh sách shot đạt chuẩn trước khi mở ví cho Pha 2 (1080p/4K).
- **Quy tắc trung thực Dry-Run vs Live:**
  - Ở chế độ **Dry-Run**, bộ kiểm tra chỉ cung cấp thông số kỹ thuật thật từ `ffprobe` (độ phân giải, fps, codec, kênh âm thanh) cùng bảng rubric 5 trục để đạo diễn tự chấm điểm — tuyệt đối không bịa điểm Vision QA giả.
  - Ở chế độ **Live (`GEMINI_API_KEY`)**, Gemini Vision chấm 5 trục (*nhận diện nhân vật, trang phục & đạo cụ, ánh sáng & bảng màu, chuyển động camera, lỗi biến dạng chữ/tay*) từ frame đầu/giữa/cuối đối chiếu với Visual Bible.

### Gate 3 — Compliance, Packaging & State Commit (`G3_COMPLIANCE_PUBLISH`)
- **Khi kích hoạt:** Trước bước `multi_channel_publisher` của mọi Case (`C1–C6`).
- **Tiêu chí duyệt:**
  1. Kiểm tra bản phát thực tế `MasterVideo.mp4` và phụ đề `.srt` tiếng Việt (không vỡ dấu, không sai thanh điệu, không lộ visible watermark khi phát hành thương mại tại Việt Nam).
  2. Xác nhận chữ trên Thumbnail **≤ 4 từ** cho màn hình di động.
  3. Xác nhận YouTube luôn ở trạng thái **`privacyStatus: "private"`** kèm `containsSyntheticMedia: true`; quảng cáo thương mại (C3) đã tách đủ 2 nhãn `#Ad`/`brand_content_toggle` và `is_aigc`.
  4. **Khóa Commit State[N]:** Đối với phim nhiều tập (C2), chỉ khi Gate 3 phê duyệt thì `state_out` của Tập `N` mới được commit làm `state_in` chính thức cho Tập `N+1`.

---

## 4. Năm Khóa Liên Tục Hình Ảnh (5 Visual Continuity Locks)

1. **Visual Bible & Style Token Lock:**
   - Mọi shot thuộc cùng một series thừa kế cùng một `styleToken`, `lightingLock`, bảng màu hex, quy ước ống kính (`lensGrammar`) và `negativePromptGlobal`. Không đổi từ khóa phong cách giữa các cảnh nếu cốt truyện không thay đổi không gian.
2. **2x2 / 3x3 Contact Sheet + Local FFmpeg Crop:**
   - Sinh 1 tấm Contact Sheet 4 góc (`2x2`) hoặc 9 góc (`3x3`) bằng **Nano Banana 2.1** (`$0.0336`/1K) thay vì gọi 4–9 lệnh ảnh rời (giảm 4x chi phí và khóa đồng nhất ánh sáng/gương mặt trên cùng một lần sinh).
   - Cắt lưới bằng lệnh local `ffmpeg -vf crop` thành các file PNG độc lập nạp vào Visual Bible, luôn hiển thị rõ giới hạn tham chiếu: **tối đa 3 ảnh trên Veo 3.1 (khóa 8s)** và **tối đa 6 ảnh trên Gemini Omni Flash**.
3. **Pre-Flight Hard Parameter Guard (Chặn HTTP 400 & Trôi Nhân Vật):**
   - Chặn kết hợp `referenceImages` cùng lúc với `lastFrame` / `first_last_frame` trên họ Veo 3.1.
   - Chặn `extend_video` và độ phân giải `4k` trên `veo-3.1-lite-generate-001`.
   - Bắt buộc truyền tường minh `aspect_ratio` khớp clip nguồn khi gọi `extend_video` (bỏ trống trên clip `9:16` sẽ mặc định về `16:9` gây lỗi 400).
   - Chặn cứng chuỗi `extend` quá **2 bước liên tiếp** (`extendStepCount <= 2`) để tránh hạ về 720p và hiện tượng trôi gương mặt (*shapeshifter drift*).
4. **Last-Frame Anchor Extraction:**
   - Sau mỗi take đạt chuẩn, `ffmpeg` trích xuất chính xác `last_frame.png` làm khung hình neo cho shot kế tiếp khi cần cắt nối liền mạch (*match-cut* hoặc chuyển động liên tục).
5. **Packaging Zero-Redescription & Camera Restraint (Chuyên Biệt C3):**
   - Khi gắn `product_plate` đã khóa bao bì, prompt cấm tuyệt đối viết lại chữ in trên nhãn, thành phần hay chi tiết logo bằng text (*Zero-Redescription*) — chỉ dẫn chiếu trực tiếp ảnh gốc `product_plate`.
   - Cấm chuyển động camera xoay 360° nhanh (`orbit_360_rapid`); chỉ dùng `static`, `dolly_in` chậm hoặc `orbit_slow` góc hẹp giữ mặt nhãn hướng về ống kính.

---

## 5. Bốn Sổ Cái Liên Tục Nội Dung (4 Narrative Continuity Ledgers)

1. **Character State Ledger:** Theo dõi vị trí địa lý, chi tiết trang phục (kể cả vết bẩn/hư hại phát sinh ở tập trước), tình trạng thể chất, cung bậc cảm xúc và danh sách đạo cụ mỗi nhân vật đang giữ.
2. **Plot Thread Tracker:** Theo dõi từng tuyến nút thắt theo 3 trạng thái `open` → `escalated` → `resolved` cùng câu cliffhanger kết tập để bảo đảm Tập `N+1` mở đầu đúng mạch Tập `N`.
3. **World & Continuity Facts Ledger:** Lưu các quy ước bất biến của thế giới truyện (thời tiết, bối cảnh năm, quy tắc công nghệ, mã seri vật phẩm, mốc sử liệu) nhằm tránh mâu thuẫn giữa các tập khi chạy Batch Fan-Out.
4. **Audio Mode & Post-Mortem Tuning Ledger:**
   - Mặc định **`voiceover_first`** cho mọi kênh tiếng Việt: tạo giọng đọc **Gemini 3.8 TTS** trước để khóa thời lượng từng beat, bảo toàn 6 thanh điệu tiếng Việt, và ép prompt video không mấp máy môi (tránh bẫy double-audio).
   - Chỉ kích hoạt **`native_dialogue_hero`** cho cận cảnh **≤ 6 giây**, 1 nhân vật nói trực diện và tự động tắt track TTS ở beat đó.
   - Mọi số liệu hậu phát hành (CTR, Hook Rate 3s, AVD %, giây rơi người xem) được tổng hợp qua **Post-Mortem Analytics Loop** và ghi thẳng vào `series.next_episode_tuning_json` để Showrunner và Story Agent tự điều chỉnh Tập `N+1`.

---

## 6. Hướng Dẫn Vận Hành 6 Pure Expert Case Blueprints (+ Module `#14`)

Hệ thống tuân thủ nguyên tắc **Case Purity**: mỗi bài toán kinh doanh dùng đúng 1 Blueprint độc lập (6–11 node, cấu trúc DAG riêng biệt, form khởi chạy riêng, xuất file `n8n-workflow.json` riêng), không gộp vào một siêu-flow cồng kềnh.

### C1 — `audio_first_doc` (8 Node · Audio-First Tuyến Tính)
- **Phù hợp:** Kênh lịch sử, tài liệu, phân tích kiến thức không lộ mặt (VD: *Sử Việt Điện Ảnh*).
- **Topology:** `Trigger → Script → Gemini 3.8 TTS + Lyria 3.5 TRƯỚC → Shot Director (cấm mấp máy môi) → Veo Lite / Omni API → FFmpeg Stitch + SRT → Gate 3 → Publish`.
- **Chi phí thực tế (có re-roll):** `$8–$12` / tập 60 giây qua API chính thức sạch visible watermark.

### C2 — `serialized_micro_drama` (11 Node · Stateful Continuity + Hybrid QA)
- **Phù hợp:** Phim ngắn nhiều tập cần giữ chặt diện mạo nhân vật và cốt truyện xuyên mùa (VD: *Sài Gòn 2099*).
- **Topology:** `Trigger → Bible + State[N-1] → Script + Delta → Contact Sheet 2x2 → Shot Director → Flow Bridge / Omni → Continuity Critic (pass | escalate → Gate 2) → FFmpeg Master → Compliance → Publish + Commit State[N]`.
- **Batch Fan-Out:** Khi sản xuất nhiều tập cùng lúc (`batch_runs`), Pha A chạy **nối tiếp** `story_script_agent` (`State[N-1] → State[N]`) để không gãy mạch truyện, sau đó Pha B mới fan-out sinh video song song qua `Semaphore(maxConcurrency = 4)`.
- **Chi phí thực tế:** `$12–$23` / tập 60 giây (Omni 720p/1080p).

### C3 — `ugc_hook_matrix` (8 Node · Parallel Cartesian Fan-Out `N × 1 × M`)
- **Phù hợp:** TikTok Shop, Shopee Affiliate, thương hiệu D2C cần thử nghiệm nhiều Hook chống *creative fatigue*.
- **Topology:** `Trigger → Split (N Hooks + 1 Body + M CTAs) → [Nhánh A: Gen N Hooks || Nhánh B: Product Plate Keyframe → Gen 1 Locked Body] → FFmpeg Cartesian Matrix → FTC & Dual Disclosure Gate → Publish`.
- **Stack ảnh khóa nhãn:** Dùng `gemini-3.1-flash-image` (`$0.067`/1K) thay vì tier lite để giữ sắc nét nhãn sản phẩm.
- **Chi phí thực tế:** `$7–$12` cho 10 biến thể quảng cáo 20 giây (tiết kiệm **> 70%** so với render rời 10 video).

### C4 — `proxy_to_master_previz` (9 Node · 2 Pha Chất Lượng Hollywood)
- **Phù hợp:** Kênh YouTube flagship CPM cao, TVC điện ảnh cần 1080p/4K nhưng phải kiểm soát chặt rủi ro đốt tiền re-roll.
- **Topology:** `Trigger → Script → Shot Director → Pass 1 Proxy 360p ($0.023/s) → FFmpeg Animatic → Director Cut Gate → Pass 2 Selective Master → Final Master → Publish`.
- **Hai đường Pha 2 minh bạch:**
  - *Đường 2A — Omni Standalone Video Upscaling (`~1.0x`):* Nâng cấp thẳng từ clip Proxy 360p lên 1080p/4K, **giữ nguyên chuyển động gốc**, không phát sinh thêm hệ số re-roll ở Pha 2.
  - *Đường 2B — Cross-Model Keyframe-Locked Re-render sang Veo Standard (`1.5x`):* Giữ keyframe chốt và render lại trên Vertex Veo Std, bắt buộc tính rõ hệ số re-roll **`1.5x`** ở Pha 2 trong bảng dự toán.
- **Chi phí thực tế:** `$11–$20` / phút 1080p–4K (giảm **60–70%** so với render thẳng Veo Standard 4K từ nháp đầu).

### C5 — `repurpose_multilang_hub` (6 Node · Zero-Video-Gen Parallel Fan-Out)
- **Phù hợp:** Tái chế tập Master đã chứng minh hiệu quả sang YouTube Shorts, TikTok, Reels và thị trường nước ngoài (`EN/JP/KR/ES`).
- **Topology:** `Trigger (Master Video) → [Nhánh A: Center-Safe 9:16 Slicer || Nhánh B: Multi-Lang Cultural Dub] → Same-Platform Duplicate Guard → Gate 3 Cultural/Sub → Multi-Region Publish`.
- **Kỹ thuật & Rào chắn:** Không gọi bất kỳ API sinh video nào (`0` lệnh Veo/Omni). Chạy local `ffmpeg crop` (gọi đúng tên kỹ thuật **Center-Safe Crop**, cảnh báo ngay nếu Master gốc thiếu `center_safe_framing` hoặc dùng `native_dialogue_hero`) kết hợp `Gemini 3.8 TTS` và `Audio Track Swap`.
- **Chi phí thực tế:** **`< $0.50` / tập** cho 3 Shorts + 1 ngôn ngữ mới (ROI cao nhất hệ thống).

### C6 — `beat_sync_trailer` (8 Node · Music BPM-First Match-Cut)
- **Phù hợp:** Trailer mùa mới cho series, MV ca nhạc AI, showcase sản phẩm/kiến trúc khớp nhịp nhạc.
- **Topology:** `Trigger → Lyria 3.5 + Deterministic Beat-Bar Grid (60/bpm × 4) → Paired Start/End Keyframes → Shot Director (muted) → First/Last Frame Gen → FFmpeg Beat-Locked Concat → Gate 3 → Publish`.
- **Rào chắn:** Cấm kẹp `referenceImages` vào chế độ `first_last_frame`; tắt hoàn toàn yêu cầu sinh nhạc nền trong prompt video để không đè lên track Lyria 3.5; hỗ trợ phân tích đỉnh năng lượng bằng `ffmpeg -af astats/ebur128`.
- **Chi phí thực tế:** `$6–$15` / trailer 45–60 giây.

### Upstream Module `#14` — Reference Shot-DNA Extractor (Tùy Chọn Gắn Đầu C1/C2/C3/C6)
- **File MP4 local:** Chạy thật `ffprobe` + `ffmpeg -vf select='gt(scene,0.35)',showinfo` để trích mốc cắt cảnh và độ dài shot trung bình (`ASL`) phục vụ xây kịch bản gốc 100%.
- **YouTube URL:** Khóa cứng ở chế độ **`Live-Only (cần GEMINI_API_KEY)`**, tuyệt đối không sinh JSON giả lập ở Dry-Run. Mọi đầu ra đều đi qua **Gate 1 Fact-Check & Originality ≥ 75%**.

### Ba Bẫy Workflow Clickbait Bị Gắn Nhãn NO-GO

| Bẫy Clickbait | Rủi Ro Thực Tế | Phương Án Thay Thế An Toàn |
| :--- | :--- | :--- |
| 1. Auto-RSS Newsjacking không qua Human Fact-Check | Tin giả, vi phạm bản quyền báo chí, khóa kênh | Case **C1** + Module `#14` + Gate 1 Fact-Check |
| 2. AI Avatar đóng chuyên gia YMYL hoặc kể Testimonial giả | Phạt FTC `>$50,000`/vi phạm, vi phạm YPP & EU AI Act | Case **C3** ở chế độ `honest_product_demo` + đủ 2 nhãn Ad/AI |
| 3. Render 100% Veo Standard 4K ngay từ nháp đầu | Chi phí `$60–$127`/phút, không hòa vốn CPM | Case **C4** Proxy 360p → Director Cut → Master Selective |

---

## 7. Công Thức Kinh Tế "Draft Cheap → Master Selectively" (T12/2026)

### 7.1. Bảng Giá Xác Minh (T12/2026)

| Hạng Mục | Đường API / Gói | Đơn Giá Xác Minh | Ghi Chú Vận Hành |
| :--- | :--- | :--- | :--- |
| **Gemini Omni 1.2 Flash** | AI Studio (`GEMINI_API_KEY`) | `360p`: `$0.023/s` · `720p`: `$0.070/s` · `1080p`: `$0.104/s` · `4K`: `$0.209/s` | Tối đa 6 ảnh ref; Standalone Upscaling `~1.0x` giữ nguyên motion |
| **Veo 3.1 Lite / Fast / Std** | Vertex AI GA (`VERTEX_API_KEY`) | Lite `720p`: `$0.05/s` · Fast: `$0.10–$0.12/s` · Std: `$0.40/s` (`4K`: `$0.60/s`) | Lite không có Extend/4K; nhảy chéo sang Veo Pha 2 tính `1.5x` |
| **Nano Banana Image (3 bậc)** | AI Studio (`GEMINI_API_KEY`) | `2.1` / `3.1-flash-lite`: `$0.0336`/1K · `3.1-flash`: `$0.067`/1K · `3-pro`: `$0.134`/1K | Batch API giảm `-50%`; Contact Sheet 2x2 tiết kiệm `4x` lượt gọi |
| **Lyria 3.5 & Gemini 3.8 TTS** | AI Studio (`GEMINI_API_KEY`) | Lyria: `$0.08`/bài · TTS: `$9`/1M audio tokens (`~$0.022`/phút TV) | Sạch Content ID cho Shorts `>60s` và video dài |
| **Google Flow UI Credits (VN)** | Gói thuê bao không cộng dồn | Free `50 cr/ngày` · Plus `$4.99` (`200 cr`) · Pro `$19.99` (`1k cr`) · Ultra 5x `$99.99` (`10k cr`) · Ultra 20x `$199.99` (`25k cr`) | Veo Lite `5–10 cr/clip`, Omni `~1 cr/s` (360p) / `~3 cr/s` (720p). **Cảnh báo khóa Visible Watermark VN** |

### 7.2. Công Thức Tính Ngân Sách Thực Tế Có Hệ Số Re-Roll

$$\text{Chi phí tập (Naive 4K)} = D \times \$0.60 \times R$$

$$\text{Chi phí tập (C4 Path 2A — Omni Upscale)} = (D \times \$0.023 \times R) + (D \times p_{\text{select}} \times P_{\text{master}} \times 1.0) + C_{\text{audio+img}}$$

$$\text{Chi phí tập (C4 Path 2B — Veo Cross-Model)} = (D \times \$0.023 \times R) + (D \times p_{\text{select}} \times P_{\text{veo}} \times 1.5) + C_{\text{audio+img}}$$

Trong đó:
- $D$: thời lượng video mục tiêu (giây);
- $R \in [1.5, 3.5]$: hệ số re-roll thực tế của giai đoạn thử nghiệm;
- $p_{\text{select}} \in [0.30, 0.50]$: tỷ lệ shot được chốt sau Director Cut Gate;
- $P_{\text{master}}$: đơn giá độ phân giải Master (`$0.104/s` cho Omni 1080p hoặc `$0.209/s` cho Omni 4K).

Áp dụng công thức này cho một tập 60 giây với $R = 2.0$, $p_{\text{select}} = 0.35$:
- Đốt thẳng Veo Standard 4K: `60 × $0.60 × 2.0 = $72.00`/tập.
- Case C4 Path 2A (1080p): `(60 × $0.023 × 2.0) + (21 × $0.104 × 1.0) + $0.10 = $5.04`/tập (hoặc `~$11–$20`/phút khi nâng tỷ lệ chọn Master lên 100% ở 1080p–4K — tiết kiệm **60–75%**).

---

## 8. Checklist Tuân Thủ Pháp Lý & Nền Tảng 2026

### 8.1. YouTube (Cập Nhật 02/11/2026)
- [ ] **Ép cứng `privacyStatus: "private"`** trên mọi payload tải lên API cho tới khi hoàn tất kiểm tra thủ công tại Gate 3 (tránh bẫy mặc định đăng `public` từ ngày 02/11/2026).
- [ ] Bật cờ **`containsSyntheticMedia: true`** cho mọi video tạo bằng AI có hình ảnh/âm thanh chân thực.
- [ ] Sử dụng nhạc **Lyria 3.5** cho Shorts dài `>60s` và video dài để tránh chặn toàn cầu do Content ID.
- [ ] Kiểm tra điểm **Anti-Slop Jaccard N-gram < 35%** so với 10 tập gần nhất và lưu `humanAuditLog`.
- [ ] Tiêu đề chữ trên Thumbnail không vượt quá **4 từ** để đọc rõ trên màn hình điện thoại.

### 8.2. Quảng Cáo UGC (FTC 16 CFR Part 465 & EU AI Act Art. 50 — Hiệu Lực 02/08/2026)
- [ ] Tuyệt đối không dùng AI avatar đóng giả khách hàng thật kể trải nghiệm cá nhân (*Fake First-Person Testimonial* — mức phạt FTC vượt `$50,000`/vi phạm).
- [ ] Khóa kịch bản quảng cáo ở khung **`honest_product_demo`** mô tả đúng tính năng sản phẩm.
- [ ] Bật **đồng thời 2 nhãn tách biệt**: nhãn thương mại (`#Ad` / `brand_content_toggle`) VÀ nhãn nội dung AI (`is_aigc` + `containsSyntheticMedia`).
- [ ] Không sản xuất nội dung giả mạo chuyên gia YMYL (y tế, tài chính, pháp lý).

### 8.3. Quy Định Visible Watermark Việt Nam & C5 Đa Vùng
- [ ] Không dùng clip xuất từ giao diện Google Flow UI làm Master thương mại hoặc Flagship tại thị trường Việt Nam (ngay cả gói Ultra 20x có thể bị khóa cứng visible watermark theo vùng).
- [ ] Mọi bản Master thương mại tại Việt Nam phải kết xuất qua **Gemini Developer API** hoặc **Vertex AI GA** (sạch visible watermark, vẫn tuân thủ nhúng SynthID ẩn).
- [ ] Khi chạy **Case C5**, áp dụng **Same-Platform Duplicate Guard**: mỗi ngôn ngữ đích (`vi-VN`, `en-US`, `ja-JP`, `ko-KR`, `es-ES`) bắt buộc phát hành lên một tài khoản/kênh vùng riêng biệt.
- [ ] Kiểm tra cờ `center_safe_framing: true` và tránh `native_dialogue_hero` đối với các tập Master có kế hoạch cắt dọc 9:16 và lồng tiếng đa ngôn ngữ.

### 8.4. Lưu Ý Xuất `n8n-workflow.json` Theo Từng Case
- Mỗi file `n8n-workflow.json` chỉ chứa đúng tập con **6–11 node** của Case đang mở (không pha trộn node thừa), dùng UUID v4 cho `id`, khớp 100% tên node giữa `nodes[].name` và `connections`, `settings.executionOrder = "v1"`.
- Các workflow có bước FFmpeg local (`n8n-nodes-base.executeCommand`) đính kèm **Sticky Note** nhắc rõ yêu cầu chạy trên **n8n Self-Hosted** có cài sẵn `ffmpeg` trong `PATH` (n8n Cloud không hỗ trợ node `executeCommand`) và hướng dẫn gắn lại credentials trước khi kích hoạt.
