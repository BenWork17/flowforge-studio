# Báo Cáo Kiểm Toán Logic Chuyên Sâu & Lộ Trình Đột Phá Chiến Lược — FlowForge Studio

> **Phạm vi tài liệu:** Kiểm toán toàn diện 8 luồng logic cốt lõi của **FlowForge Studio** (React 19 + Vite 6 + Hono + `node:sqlite` WAL + local FFmpeg 9.0.2 + Chrome MV3 Side-Panel + Gemini/Vertex AI API T12/2026), tổng kết kiến trúc đột phá **Tier-1** đã triển khai và đề xuất lộ trình chiến lược **Tier-2 (V2 Roadmap)**.
>
> **Đối tượng đọc:** Kỹ sư hệ thống, kiến trúc sư sản phẩm và đội ngũ kiểm thử chất lượng. Văn phong mô tả hệ thống phi nhân xưng, mọi nhận định đều đối chiếu trực tiếp với mã nguồn và bài kiểm thử tự động trong kho lưu trữ.

---

## 1. Phân Tích Chuyên Sâu 8 Luồng Logic Cốt Lõi & Ma Trận Lỗ Hổng P0/P1 Đã Khắc Phục

Qua kiểm toán mã nguồn theo phương pháp truy vết từ tầng dữ liệu SQLite → tầng thực thi DAG/Media → tầng API Hono → tầng giao diện Web & Chrome Extension, hệ thống được chia thành **8 luồng logic cốt lõi**:

1. **Luồng 1 — DAG Execution, Dual-Bridge & Post-Prod Assembly:** Điều phối 6 Case Blueprints (`C1`–`C6`) trong `WorkflowRunner` (`server/engine/runner.ts`) cùng các executor sinh cảnh, cắt ghép và xuất bản (`generation.ts`, `creative.ts`, `postprod-publish.ts`, `specialized.ts`). Trước kiểm toán, đầu ra `MasterVideo.mp4` bị ép hạ về `360p`, bộ TTS chỉ trả về JSON giả lập, C5 ghép tiếng bíp sóng sin `523Hz/587Hz`, `flow_bridge_handoff` bỏ qua `selected_take_id` và C3 xảy ra va chạm giữa 2 node bridge song song.
2. **Luồng 2 — AI Autopilot & Trí Nhớ Liên Tập (`Episode N → N+1`):** Khởi tạo kênh, series, Visual Bible và kịch bản nhiều tập (`server/services/autopilot-service.ts`, `server/routes/channels.ts`). Trước kiểm toán, `narrationVi` theo từng shot bị mất khi commit, `state_out_json` của C2 bị ghi đè bởi bản nháp chung chung, không lưu khung hình kết thúc (`finalFramePath`) và không truyền `start_frame_path` sang Shot 1 tập kế tiếp.
3. **Luồng 3 — Chrome MV3 Side-Panel Companion & Auto-Catch:** Cầu nối thủ công an toàn ToS trên `flow.google` (`extension/manifest.json`, `background.js`, `content.js`, `sidepanel.js`, `server/routes/bridge.ts`). Trước kiểm toán, đường dẫn cục bộ Windows trong `startFramePath` làm hỏng bản xem trước ảnh khởi đầu, thiếu nút lưu file PNG (`chrome.downloads`), thiếu chế độ khoá shot để quay nhiều take A/B, thao tác Undo không xoá bộ nhớ `ingestedDownloadIds` và `manifest.json` bỏ sót `http://localhost:3001/*`.
4. **Luồng 4 — Kiểm Định Liên Tục Vision QA & Vòng Lặp Retake:** Đối chiếu chất lượng khung hình và sửa lỗi prompt (`server/services/ai-copilot-service.ts`, `server/engine/executors/qa-human.ts`, `server/services/gemini-adapter.ts`). Trước kiểm toán, hệ thống chỉ gửi đúng 1 ảnh `last_frame.png` (không gửi ảnh nhân vật từ Visual Bible, không lấy khung đầu/giữa/cuối), không chạy trong chế độ mặc định `hybrid_flow_bridge`, không trả về bản vá prompt và `POST /reroll` bỏ rơi lý do cũng như không phát SSE.
5. **Luồng 5 — Biên Dịch Prompt, Chặn Rò Rỉ Thuật Ngữ & Ràng Buộc Model:** Đảm bảo prompt gửi sang Google Flow sạch 100% thuật ngữ nội bộ (`shared/prompt-sanitizer.ts`, `shared/cost-router.ts`). Trước kiểm toán, `validateShotParameters` bỏ qua kiểm tra trần ảnh tham chiếu cho `google-flow-ui-manual`, thông báo `fixHint` còn chứa chuỗi cấm `product_plate`, thiếu truyền tư thế nối cảnh (`exitPose → entryPose`) và bỏ qua tham số `launchParams.videoModel`.
6. **Luồng 6 — FFmpeg 9.0.2 NLE Finishing, Cắt Warp & Đóng Gói `PublishKit.zip`:** Hậu kỳ video, âm thanh và phụ đề cục bộ (`server/services/ffmpeg-service.ts`, `server/services/publish-service.ts`, `server/db/schema.ts`). Trước kiểm toán, `render_takes` thiếu cột `trim_start_sec`/`trim_end_sec` nên phần đầu/đuôi bị biến dạng AI ("jello warp") phá hỏng `last_frame.png` nối cảnh; bộ ghép chưa có crossfade, trộn lời bình/nhạc nền, sidechain ducking, chuẩn âm lượng `-14 LUFS` hay burn-in phụ đề tiếng Việt UTF-8 qua `libass`.
7. **Luồng 7 — Distribution, Tuân Thủ Watermark VN, Cost Ledger, NodeInspector & n8n Export:** Xuất bản 3 tầng, kiểm soát tuân thủ 2026 và xuất luồng sang n8n (`server/routes/distribution.ts`, `cases.ts`, `server/engine/n8n-exporter.ts`, `client/src/pages/DistributionPage.tsx`, `NodeInspector.tsx`). Trước kiểm toán, `usesFlowUiRender` bị gán cứng `false` làm mù bộ lọc visible watermark tại Việt Nam, phép tính Cost Ledger trừ nhầm số take vào số run, form Post-Mortem điền sẵn số liệu mẫu giả, và bộ xuất n8n ghi đè URL của node tiền nhiệm thay vì chèn node `FlowBridge Enqueue` riêng biệt.
8. **Luồng 8 — Đồng Thời SQLite WAL, Streaming Artifacts, SSE Hub & Vệ Sinh Tài Nguyên:** Nền tảng vận hành cục bộ bền vững (`server/db/client.ts`, `server/engine/runner.ts`, `server/routes/artifacts.ts`, `server/engine/sse-hub.ts`, `server/services/flow-importer-service.ts`). Trước kiểm toán, `withTransaction` thiếu cơ chế tái nhập `SAVEPOINT`, `WorkflowRunner` chưa có mutex theo `runId` khi hai lời gọi resume xảy ra đồng thời, `artifacts.ts` đọc đồng bộ `fs.readFileSync` và thiếu MIME audio/ASS, thiếu kiểm tra giới hạn dung lượng trước `arrayBuffer()`, và thao tác xoá bản ghi để lại tệp mồ côi trên ổ đĩa.

### Bảng Ma Trận Lỗ Hổng P0/P1 Đã Khắc Phục Triệt Để

| Mã | Mức độ | Vị trí gốc (File & Dòng trước sửa) | Nguyên nhân gốc & Tác động thực tế | Giải pháp kiến trúc đã triển khai |
| :--- | :--- | :--- | :--- | :--- |
| **P0-1** | **P0** | `postprod-publish.ts:76,165-170`, `specialized.ts:171,219-223`, `creative.ts:521-597`, `ffmpeg-service.ts:719-722,898-900`, `autopilot-service.ts:2842-2923` | Hardcode xuất Master `360p`; TTS chỉ giả lập JSON (không sinh file nhưng vẫn cộng chi phí); C5 chèn sóng sin `523Hz`; rơi mất `narrationVi` từng shot; thiếu trộn VO/BGM/ducking/burn-in phụ đề. | Lưu `narration_vi`, `subtitle_text`, `transition_type` trên `shots`; xây dựng `renderMasterNle` xuất native `720p`/`1080p` (`-preset medium -crf 19`), `xfade`, `sidechaincompress`, `loudnorm` (`-14 LUFS`), burn-in `.ass` tiếng Việt qua `libass`; thay sóng sin bằng `anullsrc`; đấu nối Gemini 3.8 TTS & Lyria 3.5 thật (Dry-Run ghi nhận `estimatedCostUsd: 0`). |
| **P0-2** | **P0** | `generation.ts:1091-1109`, `BridgeQaPage.tsx:307-310` | Truy vấn resume chọn take mới nhất theo `take_number DESC`, phớt lờ `shots.selected_take_id` và ghép cả take bị `rejected`; màn hình `/bridge` chỉ hiển thị `latestTake`. | Ưu tiên tuyệt đối `shots.selected_take_id` (chỉ nhận trạng thái khác `rejected`), fallback sang take hợp lệ mới nhất; bổ sung `POST .../select`, gallery đa take và trình so sánh A/B đồng bộ trong `MultiTakeComparePanel.tsx` & Side-Panel. |
| **P0-3** | **P0** | `creative.ts:459-476`, `postprod-publish.ts:50-77,384-389`, `generation.ts:1091-1125`, `AutopilotPage.tsx:828-880`, `extension/sidepanel.js:1149` | C2 ghi đè `state_out_json` giàu dữ liệu bằng bản nháp rỗng; C3 va chạm 2 node bridge trên cùng `runId` và không lọc theo nhánh; Autopilot chạy DAG trước khi tải ảnh chân dung; tạo contact sheet giả khi đã có ảnh thật; C1/C6 dừng ở Gate 3 nhưng thiếu dẫn hướng. | Hợp nhất bảo toàn `state_out_json`; gắn cột `branch_role` (`main`/`ugc_hooks`/`ugc_locked_body`) để C3 cô lập clip từng nhánh; định danh hàng đợi Side-Panel theo khoá tổ hợp `${runId}::${nodeId}`; tải toàn bộ `pendingFiles` hoàn tất trước khi gọi `startRun`; bỏ qua contact sheet giả khi Bible đã có chân dung thật; hiển thị banner phê duyệt Gate 3 rõ ràng. |
| **P0-4** | **P0** | `bridge.ts:140-141,244-254`, `extension/sidepanel.js:965-970`, `autopilot-service.ts:2849`, `postprod-publish.ts:384-403` | `startFramePath` trả đường dẫn đĩa Windows nên Side-Panel bỏ qua; không truyền khung hình kết tập N sang Shot 1 tập N+1; `rollingPrevLastFrameUrl` rò rỉ khung hình của shot trước qua shot trống. | Bổ sung `finalFramePath`/`finalFrameUrl` vào `EpisodeStateLedger`, tự động ghi nhận khung kết khi master/publish mọi Case; thêm `GET /api/series/:seriesId/next-episode-context`; gán tự động `start_frame_path` cho Shot 1 tập N+1; trả `startFrameUrl`/`endFrameUrl` qua `toArtifactUrlIfWithin` và reset `rollingPrevLastFrameUrl = null` khi shot chưa có take hợp lệ. |
| **P0-5** | **P0** | `server/db/schema.ts:146-162`, `ffmpeg-service.ts:282` | Không có công cụ cắt đầu/đuôi clip AI nên vùng warp `0.3s–0.6s` ở cuối clip làm bẩn `last_frame.png` truyền sang cảnh kế tiếp. | Thêm cột `trim_start_sec`, `trim_end_sec` trên `render_takes`; triển khai `PATCH /api/bridge/takes/:takeId/trim` (kiểm tra độ dài sau cắt `>= 0.4s`, hỗ trợ `autoWarpTrim: true`), gọi `extractCleanLastFrame` tại `trimEndSec - 0.08s` và phát SSE `take_updated`. |
| **P0-6** | **P0** | `ai-copilot-service.ts:686-693`, `qa-human.ts:50-60`, `gemini-adapter.ts:396-469`, `bridge.ts:1643-1654`, `BridgeQaPage.tsx:1615-1616` | Vision QA chỉ xem 1 ảnh cuối, truyền `bibleSummary = shotCode`, không chạy trong `hybrid_flow_bridge`, không sinh prompt vá lỗi; `/reroll` bỏ quên `reason`, không xoá `selected_take_id` và không phát SSE. | Trích xuất 3 keyframe thật (`head`/`mid`/`tail`) bằng `-fps_mode vfr`, gửi kèm tối đa 3 ảnh Visual Bible + `last_frame.png` shot trước + `compiledPrompt`/`styleToken`/`lightingLock` trong 1 gọi `gemini-3.8-flash` có JSON schema; kích hoạt Vision QA ở cả `hybrid_flow_bridge` khi có key và giữ Dry-Run trung thực (`visionScored: false`); bổ sung `POST .../apply-retake` làm sạch prompt, đặt lại trạng thái `awaiting_flow_bridge` và phát SSE `shot_retake_armed`. |
| **P0-7** | **P0** | `server/db/client.ts:78-92`, `server/engine/runner.ts:326-338,575` | `withTransaction` dùng `BEGIN IMMEDIATE` phẳng dễ văng lỗi khi lồng nhau; các lời gọi `resumeRunNode` đồng thời từ Web UI và Extension có thể tranh chấp thực thi lặp node. | Nâng cấp `withTransaction` với bộ đếm độ sâu theo kết nối (`WeakMap`) và `SAVEPOINT sp_ff_<n>` tái nhập; thêm mutex bất đồng bộ theo từng `runId` (`withRunMutex`) bảo vệ `executeRun`, `resumeRunNode` và `retryFromNode`. |
| **P1-1** | **P1** | `server/routes/artifacts.ts:7-21,88` | Dùng `fs.readFileSync` chặn event loop trên yêu cầu non-Range và thiếu MIME type cho `.wav`, `.mp3`, `.m4a`, `.ogg`, `.ass`, `.vtt`. | Chuyển toàn bộ sang non-blocking `fs.createReadStream` bọc Web `ReadableStream` (có huỷ file descriptor an toàn trên Windows) và bổ sung đầy đủ MIME audio + phụ đề UTF-8 với hỗ trợ HTTP `200`/`206 Range`. |
| **P1-2** | **P1** | `extension/manifest.json:21`, `extension/background.js:268-280`, `extension/content.js:189-194`, `extension/sidepanel.js:975-1128` | Thiếu quyền `http://localhost:3001/*`; Auto-Advance phá nhịp quay Multi-Take; Undo không xoá `ingestedDownloadIds`; thiếu tải file PNG cho Ingredients; thiếu phân biệt `Shot Ref` và `Bible Fallback`; kiểm tra Slate/Lexical quá ngắn (`50ms`). | Cập nhật `manifest.json` (`v1.1.0`) thêm `localhost:3001`; thêm `SET_LOCK_SHOT`, `CLEAR_INGESTED_DOWNLOAD`, `DOWNLOAD_ARTIFACT_PNG` (có danh sách loại trừ khỏi Auto-Catch); gắn nhãn `Shot Ref`/`Bible Fallback`, cảnh báo trần `3/3 Veo` vs `6/6 Omni`, nút Copy `promptToken`, thanh take inline (Chọn Winner / Cắt Warp / Retake) và ổn định hoá `textWasAccepted` (`2× rAF`). |
| **P1-3** | **P1** | `BridgeQaPage.tsx:263-270`, `client/src/lib/store.ts:189-381`, `server/routes/runs.ts:116-141` | Trang `/bridge` phải polling mỗi 5 giây vì luồng SSE extension bị khoá theo origin `chrome-extension://`; `applySseEvent` không kiểm tra `evt.runId` gây trộn trạng thái khi chuyển run nhanh. | Bổ sung endpoint `GET /api/bridge/stream` cho localhost Web UI (chặn `Sec-Fetch-Site: cross-site`), phát đủ sự kiện vòng đời take/retake/resume, thay polling bằng `subscribeBridgeStream` và kiểm tra khớp `evt.runId` trong store. |
| **P1-4** | **P1** | `autopilot-service.ts:415-603,2617-2686`, `shared/cost-router.ts:540-566,645`, `generation.ts:340-345` | `inheritedStateIn` bị bỏ qua ở 5/6 thể loại offline; commit tập N+1 ghi đè Visual Bible hiện có; `validateShotParameters` bỏ qua giới hạn ảnh ref trên `google-flow-ui-manual`; `fixHint` lộ chuỗi `product_plate`. | Bơm `inheritedStateIn` (nhân vật, trang phục, đạo cụ, sự kiện, cliffhanger) vào cả 6 thể loại; cập nhật Visual Bible không phá huỷ ở chế độ `next_episode`; nối tư thế `exitPose → entryPose`; thực thi giới hạn 3 ảnh Veo / 6 ảnh Omni cho cả chế độ Bridge; xoá thuật ngữ cấm khỏi `fixHint` và tôn trọng `launchParams.videoModel`. |
| **P1-5** | **P1** | `routes/distribution.ts:152`, `publish-service.ts:267`, `client/src/lib/api.ts:841-858`, `DistributionPage.tsx:65-73`, `BridgeQaPage.tsx:988-990`, `n8n-exporter.ts:351-370`, `channels.ts`/`bibles.ts`/`cases.ts`/`bridge.ts` | Gán cứng `usesFlowUiRender: false`; sai công thức Cost Ledger; điền số liệu Post-Mortem giả; gắn nhãn Watch-Folder "ACTIVE 750ms" sai thực tế; `n8n-exporter` ghi đè URL node tiền nhiệm; thiếu Zod, thiếu chặn dung lượng trước `arrayBuffer()`, thiếu dọn tệp mồ côi. | Triển khai `detectEpisodeFlowUiWatermarkRisk(db, episodeId)` kiểm tra take thật; đồng bộ `workflow_runs.total_flow_credits` và sửa tổng hợp Cost Ledger; đặt mặc định Post-Mortem về `0`; đổi nhãn thành **Quét thư mục thủ công** trung thực; chèn node chuyên biệt `FlowBridge Enqueue` trong `n8n-exporter.ts`; bổ sung Zod, kiểm tra giới hạn dung lượng trước `arrayBuffer()`, kiểm tra `fs.realpathSync.native`, dọn artifact an toàn khi xoá, nối nút lưu cấu hình `NodeInspector` và bọc `.catch()` trên mọi tác vụ bất đồng bộ & SSE. |

*Truy vết chuỗi tích hợp mã nguồn:* Slice A1 (`9e8d91c` — Contracts, SQLite migrations & Media/TTS/Vision services), Slice B (`cf00d9a` — Chrome MV3 Side-Panel `v1.1.0`), Slice C (`2cdc1a7` — Web UI NLE/Multi-Take/Vision QA/Autopilot Continuity), Slice A2 (`16aefe4` — DAG Executors, Bridge SSE, Run Mutex, Routes & n8n Exporter) và Slice D (Bộ kiểm thử Vitest/FFmpeg 9.0.2 + Tài liệu kiểm toán & Lộ trình).

---

## 2. Kiến Trúc Vòng Lặp Sản Xuất Đột Phá Tier-1 Đã Triển Khai

Hệ thống Tier-1 hợp nhất toàn bộ quy trình từ ý tưởng đến tệp phát hành hoàn chỉnh ngay trên máy cục bộ Windows, loại bỏ hoàn toàn "thuế chuyển ứng dụng 4 công cụ" (`ChatGPT → ElevenLabs/Vbee → Google Flow → CapCut`) mà vẫn giữ ranh giới **100% an toàn ToS Google Flow**.

### Sơ Đồ Kiến Trúc Vòng Lặp Sáng Tạo Khép Kín (End-to-End Creator Loop)

```mermaid
flowchart LR
    A["AI Autopilot<br/>(Kịch bản + State[N-1] + Hero Frame)"] --> B["SQLite WAL + Visual Bible<br/>(Shot DNA + narration_vi + branch_role)"]
    B --> C["Chrome MV3 Side-Panel v1.1.0<br/>(Copy/Lưu PNG + Fill Prompt + Lock Multi-Take)"]
    C --> D["Google Flow UI (flow.google)<br/>(Người dùng thao tác thủ công 100%)"]
    D --> E["Auto-Catch / Bridge Ingest<br/>(ffprobe + last_frame.png + SSE)"]
    E --> F["3-Frame Vision QA (T1-3)<br/>(Head/Mid/Tail + Bible Portraits)"]
    F -- "Lệch nhận diện / lỗi tay" --> G["1-Click Surgical Retake<br/>(Làm sạch prompt -> Bắn SSE về Side-Panel)"]
    G --> C
    F -- "Đạt chuẩn / Warp nhẹ" --> H["Multi-Take A/B & Warp Trimmer (T1-2)<br/>(Chọn Winner + Cắt 0.4s + Tách Last Frame sạch)"]
    H --> I["Studio Audio & NLE Finishing (T1-1 & T1-2)<br/>(Gemini 3.8 TTS / Upload VO + BGM Ducking + -14 LUFS + libass .ASS)"]
    I --> J["PublishKit.zip (720p/1080p)<br/>(Clean MP4 + Subtitled MP4 + .SRT + .ASS)"]
    I --> K["Commit State[N] + Closing Hero Frame (T1-4)<br/>(Tự động nạp vào Tập N+1)"]
    K --> A
```

### Luồng Tương Tác Thời Gian Thực Giữa Web UI, Hono Server, FFmpeg 9.0.2 & Chrome Side-Panel

```mermaid
sequenceDiagram
    participant UI as Web UI (/bridge & /autopilot)
    participant API as Hono Server (:3001)
    participant DB as SQLite WAL (SAVEPOINT + Run Mutex)
    participant FF as Local FFmpeg 9.0.2
    participant EXT as Chrome Side-Panel (flow.google)

    EXT->>API: POST /api/bridge/extension/auto-ingest (X-FlowForge-Ext-Token)
    API->>FF: probeMedia + extractLastFrame (-fps_mode vfr)
    API->>DB: INSERT render_takes (resolution thật, flow_credits_used)
    API-->>UI: SSE /api/bridge/stream (take_ingested, queue_updated)
    UI->>API: POST /api/bridge/takes/:takeId/audit
    API->>FF: extractThreeKeyframes (head, mid, tail)
    API->>DB: Lưu keyframes_json + audit_report_json (Live Vision hoặc Dry-Run trung thực)
    alt Cần sửa lỗi và quay lại
        UI->>API: POST /api/bridge/takes/:takeId/apply-retake
        API->>DB: Sanitize prompt + reject take + clear selected_take_id
        API-->>EXT: SSE /api/bridge/extension/stream (shot_retake_armed)
    else Chọn Winner và cắt warp
        UI->>API: POST .../select & PATCH .../trim (autoWarpTrim: true)
        API->>FF: extractCleanLastFrame (trimEndSec - 0.08s)
        API->>DB: Cập nhật trim_start_sec, trim_end_sec, last_frame_path sạch
        UI->>API: POST /api/episodes/:id/finishing/render (720p/1080p, burnSubtitles)
        API->>FF: renderMasterNle (trim + xfade + sidechaincompress + loudnorm + ass)
        API->>DB: Lưu master/burned/srt/ass + commit state_out_json.finalFramePath
    end
```

### Bốn Trụ Cột Kỹ Thuật Tier-1 Đã Hoàn Thiện

#### T1-1 — Voiceover Tiếng Việt Chuẩn 6 Thanh Điệu & Hậu Kỳ Âm Thanh Studio
- **Gemini 3.8 TTS Live (`server/services/gemini-adapter.ts`):** Sử dụng chuỗi model `gemini-3.8-flash-tts` → fallback `gemini-3.8-flash-lite-tts` qua `@google/genai` với `responseModalities: ['AUDIO']`, hỗ trợ 8 giọng studio đa ngôn ngữ chuẩn hoá (`Kore`, `Zephyr`, `Puck`, `Charon`, `Aoede`, `Fenrir`, `Leda`, `Orus`) ở cả chế độ độc thoại (`prebuiltVoiceConfig`) lẫn hội thoại 2 nhân vật (`multiSpeakerVoiceConfig` cho kịch bản phim ngắn).
- **Bộ đóng gói `wrapRawPcmToWav`:** Kiểm tra 4 byte đầu của payload trả về từ API; nếu là PCM thô (`audio/L16;codec=pcm;rate=24000`, không bắt đầu bằng `RIFF`), tự động chèn header chuẩn RIFF/WAVE 44 byte (`24kHz`, `16-bit`, `mono`) để `ffprobe`, FFmpeg và thẻ `<audio>` trình duyệt đọc ổn định; giữ nguyên không bọc lặp nếu buffer đã có header `RIFF`.
- **Tương thích Offline & Nhạc Nền Sạch Bản Quyền:** Hỗ trợ tải lên file giọng đọc/nhạc nền cục bộ (`POST /api/episodes/:episodeId/audio/upload`, chặn trần `50 MB` trước khi đọc `arrayBuffer`, thẩm định luồng âm thanh bằng `ffprobe`) và tuỳ chọn sinh nhạc nền sạch Content ID qua `lyria-3.5` (`/v1beta/interactions`). Toàn bộ mã tạo tiếng bíp `523Hz/587Hz` đã bị loại bỏ và thay bằng `anullsrc` khi nguồn không có âm thanh.
- **Trộn Âm Thanh NLE (`renderMasterNle`):** Tự động nén nhạc nền dưới lời đọc bằng bộ lọc `sidechaincompress` (có tuỳ chỉnh `bgmVolumeDb` từ `-24 dB` đến `-6 dB`) và chuẩn hoá âm lượng phát sóng `-14 LUFS` bằng `loudnorm=I=-14:TP=-1.5:LRA=11`.

#### T1-2 — Bộ Hậu Kỳ Precision Multi-Take NLE & Phụ Đề Tiếng Việt `libass`
- **Multi-Take A/B Compare & Winner Selection:** Giao diện `MultiTakeComparePanel.tsx` cùng endpoint `POST /api/bridge/takes/:takeId/select` cho phép phát đồng bộ hai take A/B, khoá người thắng cuộc vào `shots.selected_take_id` và đảm bảo `flow_bridge_handoff` không bao giờ ghép take đã bị `rejected`.
- **Cắt Warp AI & Tái Tách `last_frame.png` Sạch:** `PATCH /api/bridge/takes/:takeId/trim` kiểm tra ràng buộc thời lượng hiệu dụng `>= 0.4s`, hỗ trợ cắt nhanh 1 chạm (`autoWarpTrim: true`, cắt `0.4s` đầu/đuôi với clip `>= 1.6s`) và gọi `extractCleanLastFrame` tại `trimEndSec - 0.08s`, ngăn vùng biến dạng ở đuôi clip đầu độc khung hình khởi đầu của shot kế tiếp.
- **Xuất Master Độ Phân Giải Thực & Burn-in `.ass` Tiếng Việt:** `renderMasterNle` hỗ trợ đầy đủ `720p` (`1280×720` / `720×1280`) và `1080p` (`1920×1080` / `1080×1920`) với bộ mã `libx264 -preset medium -crf 19`, tự động bảo vệ bộ lọc `xfade`/`acrossfade` (chỉ bật khi mọi clip sau cắt có độ dài `>= crossfadeSec * 2 + 0.25s`), sinh đồng thời `.srt` và `.ass` UTF-8 BOM chuẩn NFC (`Fontname: Segoe UI`, thoát đường dẫn Windows an toàn cho `libass`) với 3 cấu hình hiển thị (`tiktok_bold`, `cinema_16_9`, `minimal`). `buildPublishKitZip` đóng gói đầy đủ `MasterVideo.mp4`, `MasterVideo_subtitled.mp4`, `subtitles.srt` và `subtitles.ass`.

#### T1-3 — Kiểm Định Vision 3 Khung Hình Gắn Visual Bible & Vá Prompt 1 Chạm
- **Trích Xuất 3 Keyframe Thật (`extractThreeKeyframes`):** Luôn trích xuất 3 khung `head`, `mid`, `tail` trong vùng đã cắt (`trimStartSec..trimEndSec`) bằng FFmpeg `-fps_mode vfr` và lưu vết vào `render_takes.keyframes_json`.
- **Đối Chiếu Đa Phương Thức & Ranh Giới Trung Thực:** Khi cấu hình `GEMINI_API_KEY`, hệ thống chạy `gemini-3.8-flash` (hoạt động trên cả `live_api` và `hybrid_flow_bridge`) đối chiếu đồng thời 3 keyframe take + tối đa 3 ảnh chân dung Visual Bible + `last_frame.png` của shot liền trước cùng `compiledPrompt`/`styleToken`/`lightingLock`, trả về điểm 5 trục, danh sách `defects[]`, mốc cắt khuyến nghị (`recommendedTrimStartSec`/`EndSec`) và bản vá `retakeFixPrompt`. Khi ở chế độ Dry-Run không có API key, hệ thống trả về `mode: 'dry_run_ffprobe_manual'`, `visionScored: false`, `overallScore: null`, hiển thị 3 khung ảnh thật cùng thông số `ffprobe` và thanh chấm tay — tuyệt đối không tự bịa điểm Vision.
- **Vòng Lặp Surgical Retake:** `POST /api/bridge/takes/:takeId/apply-retake` làm sạch prompt bằng `sanitizeFlowPrompt` (0 rò rỉ thuật ngữ nội bộ), hợp nhất `negativePromptAdditions`, đánh dấu take `rejected` kèm lý do `reroll_reason`, xoá `selected_take_id`, chuyển shot về `awaiting_flow_bridge` và phát sự kiện SSE `shot_retake_armed` cập nhật tức thì sang Chrome Side-Panel.

#### T1-4 — Chuỗi Liên Kết Hình Ảnh Side-Panel & Trí Nhớ Liên Tập (`Episode N → N+1`)
- **Chrome MV3 Side-Panel `v1.1.0`:** Chọn hàng đợi theo khoá tổ hợp `${runId}::${nodeId}` (giải quyết hoàn toàn luồng 2 nhánh C3 Hooks/Body), hiển thị trực quan thẻ **Start Frame / Clean Last Frame** (nút Copy PNG + Lưu PNG qua `chrome.downloads`), dải **Ingredients** phân tách nhãn `Shot Ref` và `Bible Fallback` kèm bộ đếm trần `3/3 Veo` vs `6/6 Omni` và nút Copy `promptToken`, công tắc **Khoá Shot (Nhiều Take A/B)** ngăn nhảy shot sớm, cùng nút chọn Winner / Cắt Warp / Áp dụng Retake ngay trong panel.
- **Trí Nhớ Liên Tập & Nối Khung Hình Hero:** Khi Tập N hoàn tất `finishing/render` hoặc publish trên bất kỳ Case nào (`C1`–`C6`), hệ thống ghi nhận khung hình kết sạch vào `state_out_json.finalFramePath`. Endpoint `GET /api/series/:seriesId/next-episode-context` cung cấp trạng thái nhân vật, trang phục, đạo cụ và `finalFrameUrl` cho màn hình `/autopilot`; khi commit Tập N+1 (`mode: 'next_episode'`), Shot 1 tự động nhận `start_frame_path = EpN.finalFramePath` và giữ nguyên `narration_vi` từng cảnh.

### Tổng Hợp Di Trú CSDL SQLite (15 Cột Idempotent Qua `ensureSchemaMigrations`)

| Bảng SQLite | Các cột mới bổ sung (tự động `ALTER TABLE` an toàn trên DB cũ) | Mục đích kiến trúc |
| :--- | :--- | :--- |
| `shots` | `narration_vi`, `subtitle_text`, `transition_type`, `branch_role` | Lưu lời đọc/phụ đề từng cảnh, kiểu chuyển cảnh và cô lập nhánh C3 (`ugc_hooks` / `ugc_locked_body`). |
| `render_takes` | `trim_start_sec`, `trim_end_sec`, `keyframes_json`, `reroll_reason` | Lưu mốc cắt warp AI, 3 keyframe kiểm định thật và lịch sử lý do quay lại. |
| `episodes` | `voiceover_path`, `voiceover_config_json`, `bgm_path`, `bgm_volume_db`, `subtitles_ass_path`, `burned_master_video_path`, `finishing_config_json` | Lưu đầy đủ tài sản âm thanh, phụ đề `.ass`, Master đã đốt chữ và cấu hình hậu kỳ NLE. |

---

## 3. Lộ Trình Hướng Đi Đột Phá Chiến Lược Tier-2 (V2 Roadmap)

Sau khi Tier-1 khép kín vòng lặp sản xuất đơn kênh trên máy cục bộ, **Tier-2 (V2 Roadmap)** định vị FlowForge Studio chuyển dịch từ *công cụ sản xuất tập đơn lẻ* sang **hệ điều hành tăng trưởng đa kênh dựa trên dữ liệu giữ chân người xem**.

### Bốn Trụ Cột Chiến Lược Tier-2

#### T2-1 — Viral Reference Deconstructor & Closed-Loop YouTube Retention Optimizer
- **Bài toán giải quyết:** Đội ngũ sáng tạo hiện phải tự ước lượng nhịp cắt cảnh từ video thịnh hành và nhập tay chỉ số hiệu suất sau đăng tải, làm đứt gãy vòng lặp tối ưu kịch bản cho tập tiếp theo.
- **Cơ chế đột phá:**
  1. **Deconstructor cấu trúc:** Nâng cấp Module `#14` gọi `gemini-3.8-flash` với YouTube URI công khai (`fileData: { fileUri, mimeType: 'video/mp4' }`) kèm `responseJsonSchema` nghiêm ngặt để tách bản đồ nhịp cắt (*Shot-Length Cadence*), công thức móc câu 3 giây (*Hook Formula*) và điểm ngắt chú ý (*Pattern Interrupts*). Cung cấp nút 1 chạm **"Nhân bản nhịp dựng (Cốt truyện nguyên bản)"** bơm thẳng cấu trúc vào AI Autopilot (đảm bảo nguyên bản nội dung `>= 75%`).
  2. **Vòng lặp dữ liệu giữ chân khép kín:** Kết nối YouTube Analytics API OAuth đọc tự động biểu đồ giữ chân (CTR, Hook 3s, AVD, giây rớt người xem), tự động biên dịch thành luật điều chỉnh trong `series.next_episode_tuning_json` để tập kế tiếp tự rút ngắn hoặc đổi kiểu mở màn.

#### T2-2 — Character Voice Cloning & C5 Multi-Region Cultural Dub Factory
- **Bài toán giải quyết:** Phim ngắn nhiều tập bị lệch chất giọng nhân vật giữa các tập hoặc phải thuê phòng thu lồng tiếng thủ công khi mở rộng từ Việt Nam sang thị trường quốc tế (`EN`, `JA`, `ES`, `ID`).
- **Cơ chế đột phá:**
  1. **Thư viện giọng cố định theo Visual Bible:** Gắn mã giọng tuỳ biến Gemini (`POST /v1beta/voices`) trực tiếp lên từng bản ghi `bible_assets` (`asset_type = 'character'`), đảm bảo cùng một nhân vật giữ nhất quán âm sắc xuyên suốt mùa phim.
  2. **Nhà máy lồng tiếng văn hoá C5 (Zero-Video-Gen):** Tự động dịch thích ứng ngữ cảnh văn hoá, sinh voiceover đa ngôn ngữ bằng Gemini 3.8 TTS, áp dụng co giãn tempo `setpts` trong biên độ an toàn `±10%` để khớp nhịp cảnh quay, đóng gói bộ font đa hệ chữ (Latin/CJK/Thai) cho `libass` và thực thi cứng **Same-Platform Duplicate Guard** (1 ngôn ngữ = 1 tài khoản kênh vùng riêng).

#### T2-3 — Hybrid Local ComfyUI GPU Overflow + Multi-Seat Director Review + Direct Platform Scheduling
- **Bài toán giải quyết:** Nhà sản xuất khối lượng lớn gặp nút thắt khi cạn hạn mức credit Google Flow cuối tháng, cần phê duyệt song song nhiều vai trò (Biên kịch / Đạo diễn / Kiểm duyệt) và muốn đẩy nháp lên lịch đăng trực tiếp thay vì tải thủ công `PublishKit.zip`.
- **Cơ chế đột phá:**
  1. **Local ComfyUI GPU Overflow:** Bổ sung node executor kết nối ComfyUI REST API cục bộ cho tác vụ sinh keyframe khởi tạo và upscale `2x/4x` bằng GPU nội bộ với chi phí credit bằng `0`.
  2. **Multi-Seat Director Review trên LAN:** Giao diện phê duyệt tối ưu di động/máy tính bảng trong mạng nội bộ cho Gate 2 (QA Continuity) và Gate 3 (Final Master), kèm phân quyền vai trò nhẹ trên SQLite.
  3. **Lên lịch xuất bản nháp trực tiếp:** Tích hợp đối tác TikTok Content Posting API (`MEDIA_UPLOAD` vào hộp thư nháp kèm cờ `is_aigc` và `brand_content_toggle`) và YouTube Data API v3 (luôn khoá `privacyStatus: 'private'` + `containsSyntheticMedia: true`) kèm theo dõi thử nghiệm A/B thumbnail.

#### T2-4 — Multi-Channel Credit Pool & Automated Hook A/B Testing
- **Bài toán giải quyết:** Các studio vận hành đồng thời `5–20` kênh khó phân bổ hạn mức credit Flow theo tháng (vốn không cộng dồn) cũng như khó đo lường khoa học xem biến thể Hook 3 giây nào thực sự thắng trên tập khán giả thật.
- **Cơ chế đột phá:**
  1. **Quỹ điều phối hạn mức đa kênh (Multi-Channel Credit Pool):** Quản lý tập trung ngân sách Flow Credits (đếm ngược chu kỳ tháng tránh lãng phí) và chi phí API Track A/B theo từng kênh/series, tự động định tuyến cảnh nháp sang gói tiết kiệm (`Omni 360p` / `Veo Lite`) khi chạm ngưỡng cảnh báo ngân sách.
  2. **Automated Hook A/B Testing:** Mở rộng ma trận `N×1×M` của Case C3 và mở đầu 3 giây của Case C1 để tự động xuất `3–5` biến thể Hook ghép chung 1 thân video đã khoá, gắn mã truy vết chiến dịch, đối chiếu tỷ lệ giữ chân 3 giây đầu giữa các biến thể và đề xuất nhân rộng công thức Hook thắng cuộc cho tập tiếp theo.

### Ma Trận Chấm Điểm Chiến Lược Tier-2 (`Impact × Feasibility × Defensibility`)

*Thang điểm 1–10; Tổng điểm ưu tiên tính theo công thức trọng số: `0.45 × Impact + 0.30 × Feasibility + 0.25 × Defensibility`.*

| Mã | Hướng đi đột phá | Impact (45%) | Feasibility (30%) | Defensibility (25%) | Điểm tổng hợp | Mốc phát hành đề xuất | Điều kiện tiên quyết chính |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **T2-4** | **Multi-Channel Credit Pool & Automated Hook A/B Testing** | `9.0` | `8.5` | `8.0` | **`8.60`** | **V2.1** | Chuẩn hoá bảng ngân sách kênh trên SQLite + tận dụng trực tiếp ma trận C3 & Cost Ledger đã sửa ở Tier-1. |
| **T2-1** | **Viral Reference Deconstructor & Closed-Loop YouTube Retention Optimizer** | `9.5` | `7.5` | `8.5` | **`8.65`** | **V2.1–V2.2** | Nâng cấp schema JSON cho `analyzeYoutubeUrlLive` (làm ngay V2.1) + xác minh ứng dụng YouTube Analytics OAuth (V2.2). |
| **T2-2** | **Character Voice Cloning & C5 Multi-Region Cultural Dub Factory** | `9.0` | `7.0` | `9.0` | **`8.40`** | **V2.2** | Quản lý vòng đời giọng tuỳ biến `/v1beta/voices`, gói font đa hệ chữ CJK/Latin cho `libass` và kiểm thử `setpts`. |
| **T2-3** | **Hybrid Local ComfyUI GPU Overflow + Multi-Seat Director Review + Direct Platform Scheduling** | `8.5` | `6.0` | `8.5` | **`7.75`** | **V2.3–V2.4** | Môi trường GPU cục bộ tuỳ chọn (ComfyUI), xác thực nhiều tài khoản nội bộ LAN và duyệt đối tác API TikTok/YouTube. |

---

## 4. Tiêu Chuẩn Bảo Mật, Tuân Thủ ToS Google Flow & Chiến Lược Kiểm Thử FFmpeg/SQLite

### 4.1. Ranh Giới An Toàn ToS Google Flow (`extension/`)
- **Thao tác người dùng 100% (Human-in-the-Loop):** Chrome MV3 Side-Panel chỉ hỗ trợ sao chép/lưu ảnh tham chiếu, điền văn bản prompt theo thao tác bấm nút trực tiếp của đạo diễn và lắng nghe tệp video hoàn chỉnh tải về thư mục cho phép (`chrome.downloads`).
- **Cấm tuyệt đối kỹ thuật vi phạm:** `extension/content.js` không chứa lệnh `fetch`, không truy cập `chrome.storage`, không đọc `document.cookie`, không gọi `.click()` tự động lên nút Generate/Download, không vượt CAPTCHA và không gọi API nội bộ không công khai của Google Flow.

### 4.2. Kiến Trúc Bảo Mật Localhost, Extension & Tệp Tin
- **Chống DNS Rebinding & CORS nghiêm ngặt (`server/services/extension-security.ts`):** Toàn bộ `/api/*` kiểm tra `Host` phải thuộc loopback (`localhost`, `127.0.0.1`, `[::1]`). Origin `chrome-extension://<32-char-id>` chỉ được phép truy cập `/api/bridge/extension/*` và `/api/artifacts/*` (có header `Access-Control-Allow-Private-Network: true`), kèm xác thực mã 256-bit `X-FlowForge-Ext-Token` và ghim cố định `pairedExtensionId` sau khi xác thực thành công.
- **Bảo vệ Secret & SSRF:** Các khoá API (`GEMINI_API_KEY`, `VERTEX_API_KEY`, `extensionPairingToken`) lưu cục bộ tại `data/secrets.local.json` (được loại trừ trong `.gitignore`) và luôn trả về dạng che dấu (`••••`) trên mọi phản hồi `GET`/`PUT /api/settings`. Endpoint tiết lộ/xoay vòng token và `/api/bridge/stream` từ chối mọi yêu cầu có `Sec-Fetch-Site: cross-site`. Địa chỉ `n8nResumeUrl` chỉ chấp nhận loopback hoặc host `n8nWebhookUrl` đã khai báo (chặn tuyệt đối địa chỉ metadata đám mây `169.254.169.254` và mạng nội bộ không hợp lệ).
- **An toàn đường dẫn & chống quá tải bộ nhớ:**
  - Bộ nhập Takeout ZIP (`flow-importer-service.ts`) giải nén bằng `yauzl` streaming, chặn Zip-Slip (`../`), chặn Unix symlink (`0o120000`) và kiểm tra giới hạn dung lượng (`250 MB` cho ZIP, `500 MB` cho clip, `50 MB` cho audio tập) **trước** khi gọi `file.arrayBuffer()`.
  - Đường dẫn tệp cục bộ được kiểm chứng kép bằng `assertSafePathWithin` và `fs.realpathSync.native` nhằm chặn symlink/junction thoát khỏi thư mục cho phép trên Windows, đồng thời chặn NTFS Alternate Data Streams (`:`).

### 4.3. Chính Sách Tuân Thủ Nền Tảng & Watermark Việt Nam (T12/2026)
- **Phát hiện Watermark VN trung thực (`detectEpisodeFlowUiWatermarkRisk`):** Tự động kiểm tra các take đang được chọn/còn hiệu lực của tập phim; nếu có bất kỳ take nào thuộc `flow_ui_bridge` / `google-flow-ui-manual` hoặc mang cờ `visible_watermark_risk = 1`, hệ thống gán `usesFlowUiRender: true`. Với bối cảnh quảng cáo thương mại (C3) hoặc Flagship (C4) tại thị trường `VN`, cổng tuân thủ tự động chặn xuất bản (`blocked_compliance`) và khuyến nghị chuyển sang API chính thức Track A/B.
- **Khai báo nội dung tổng hợp & FTC 16 CFR Part 465:** Mọi tác vụ YouTube bị khoá cứng `privacyStatus: 'private'` khi khởi tạo kèm cờ `containsSyntheticMedia: true`; mọi tác vụ quảng cáo C3 yêu cầu đồng thời nhãn quảng cáo (`#Ad` / `brand_content_toggle`), nhãn AI (`is_aigc`) và cấm testimonial người thứ nhất giả mạo.

### 4.4. Quy Chuẩn Vận Hành FFmpeg 9.0.2 (Windows) & Kim Tự Tháp Kiểm Thử Tự Động

**6 Quy chuẩn bắt buộc đối với mọi lệnh FFmpeg cục bộ:**
1. Luôn gọi `execFile('ffmpeg' | 'ffprobe', args, { windowsHide: true })` — tuyệt đối không ghép chuỗi shell.
2. Luôn sử dụng `-fps_mode vfr` (không dùng cờ lỗi thời `-vsync vfr` đã bị loại bỏ trên FFmpeg 9.x).
3. Nguồn video thiếu âm thanh được bù bằng luồng im lặng `anullsrc=r=44100:cl=stereo` — không dùng sóng sin giả.
4. Phụ đề `.ass` ghi chuẩn UTF-8 BOM + NFC, dùng font sẵn có trên Windows (`Segoe UI`), thoát dấu `\` và `:` khi truyền vào `ass=filename='...':fontsdir='C\\:/Windows/Fonts'`.
5. Trước khi chạy `xfade`, mọi clip được chuẩn hoá đồng nhất độ phân giải, `fps=24`, `setsar=1`, `format=yuv420p`, `setpts=PTS-STARTPTS` và tự động tắt crossfade nếu có clip ngắn hơn `crossfadeSec * 2 + 0.25s`.
6. Mọi bộ kiểm thử tích hợp tạo thư mục tạm cô lập qua `fs.mkdtempSync` và dọn sạch trong `afterAll`/`afterEach`.

**Kim tự tháp kiểm thử tự động (`pnpm typecheck`, `pnpm test`, `pnpm build`):**

| Tầng kiểm thử | Tệp kiểm thử | Trọng tâm xác minh |
| :--- | :--- | :--- |
| **Tầng 1 — Domain & DAG** | `tests/dag-engine.test.ts`, `tests/cases-and-n8n.test.ts`, `tests/validators-and-copilots.test.ts` | Tính bền vững SQLite WAL qua restart, kiểm định đồ thị Kahn, 6 topology Case độc lập, node chuyên biệt `FlowBridge Enqueue` trong xuất n8n, ràng buộc Veo/Omni và FTC/VN compliance. |
| **Tầng 2 — Media & Autopilot** | `tests/ffmpeg-real.test.ts`, `tests/autopilot-and-fixes.test.ts` | FFmpeg 9.0.2 thật (cắt lưới contact sheet, dò chuyển cảnh `-fps_mode vfr`, ma trận C3, cắt 9:16 C5, bộ lọc `.crdownload`), rào chắn 0 rò rỉ thuật ngữ prompt và CRUD đầy đủ. |
| **Tầng 3 — Security & Importer** | `tests/extension-and-importer.test.ts`, `tests/api.integration.test.ts` | Anti-DNS-Rebinding, CORS + Token 256-bit + Pinning, SSRF n8n callback, Zip-Slip/Symlink Takeout ZIP, ranh giới trung thực Module `#14` (YouTube Live-Only). |
| **Tầng 4 — Breakthrough Tier-1 E2E** | `tests/breakthrough-nle-and-continuity.test.ts` | **(a)** Cắt warp + tách `last_frame.png` sạch + trộn WAV VO/BGM + render `720p` burn-in `.ass` tiếng Việt + kiểm tra nội dung `PublishKit.zip`; **(b)** `wrapRawPcmToWav` kiểm chứng bằng `ffprobe` + 3-frame Dry-Run Vision QA trung thực; **(c)** Chọn Winner `selected_take_id`, Surgical Retake 0 rò rỉ, cô lập C3 dual-bridge, `SAVEPOINT` lồng nhau và mutex theo `runId`; **(d)** Nối Hero Frame + `stateOut` Tập 1 → Tập 2 và reset `rollingPrevLastFrameUrl`; **(e)** Streaming `.wav`/`.ass` (`200`/`206`), phát hiện Flow UI watermark thật, mirror endpoint extension và kiểm tra `manifest.json` (`localhost:3001` + `127.0.0.1:3001`). |
