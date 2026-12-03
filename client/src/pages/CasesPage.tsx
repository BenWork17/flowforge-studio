import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Calculator,
  CheckCircle2,
  Compass,
  GitBranch,
  Layers,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Volume2,
  Zap,
} from 'lucide-react';
import {
  CASE_BLUEPRINT_LIST,
  NODE_CATALOG,
  NO_GO_CLICKBAIT_TRAPS,
  PRICING_2026,
  calculateSeriesEconomics,
  recommendCase,
  type CaseAdvisorQuiz,
  type CaseBlueprint,
  type CaseId,
  type CaseRecommendationResult,
  type EconomicsRequest,
  type SeriesEconomicsResult,
} from '@shared/index';
import { api } from '@/lib/api';
import { navigateTo } from '@/lib/router';
import { useStudioStore } from '@/lib/store';

function MiniDagPreview({ blueprint }: { blueprint: CaseBlueprint }): React.ReactElement {
  const { nodes, edges } = blueprint.defaultGraph;
  const xs = nodes.map((n) => n.position.x);
  const ys = nodes.map((n) => n.position.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs, minX + 100);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys, minY + 100);

  const width = 320;
  const height = 74;
  const padX = 18;
  const padY = 16;

  const scaleX = (x: number): number =>
    padX + ((x - minX) / Math.max(1, maxX - minX)) * (width - padX * 2);
  const scaleY = (y: number): number => {
    if (maxY - minY < 10) return height / 2;
    return padY + ((y - minY) / (maxY - minY)) * (height - padY * 2);
  };

  const posMap = new Map(nodes.map((n) => [n.id, { x: scaleX(n.position.x), y: scaleY(n.position.y) }]));

  return (
    <div className="studio-well rounded-lg px-2 py-1.5">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-[68px] w-full overflow-visible">
        {edges.map((edge) => {
          const from = posMap.get(edge.source);
          const to = posMap.get(edge.target);
          if (!from || !to) return null;
          const isEscalate = edge.sourceHandle === 'escalate';
          return (
            <line
              key={edge.id}
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              stroke={isEscalate ? '#f59e0b' : '#334460'}
              strokeWidth={isEscalate ? 1.6 : 1.3}
              strokeDasharray={isEscalate ? '3 2' : undefined}
            />
          );
        })}
        {nodes.map((node) => {
          const pt = posMap.get(node.id);
          if (!pt) return null;
          const cat = NODE_CATALOG[node.type];
          return (
            <g key={node.id}>
              <circle
                cx={pt.x}
                cy={pt.y}
                r={5.5}
                fill="#0D1119"
                stroke={cat.accentColor}
                strokeWidth={2}
              />
              <title>{`${node.label} (${cat.type})`}</title>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const GOAL_OPTIONS: Array<{ value: CaseAdvisorQuiz['goal']; label: string; hint: string }> = [
  {
    value: 'storytelling_doc',
    label: 'Kể chuyện / Tài liệu không lộ mặt',
    hint: 'Lịch sử, giải thích, tin tức có kiểm chứng (Audio-First)',
  },
  {
    value: 'character_series',
    label: 'Phim ngắn nhiều tập giữ nhân vật',
    hint: 'Sci-Fi, Drama nối tập State[N-1] → State[N]',
  },
  {
    value: 'ecommerce_ads',
    label: 'Quảng cáo sản phẩm UGC / E-Commerce',
    hint: 'TikTok Shop, Shopee, D2C cần test nhiều Hook',
  },
  {
    value: 'flagship_cinematic',
    label: 'Video Flagship 1080p/4K điện ảnh',
    hint: 'YouTube CPM cao, TVC cần duyệt Proxy 360p trước',
  },
  {
    value: 'repurpose_existing_master',
    label: 'Tái chế Master sẵn có sang 9:16 & đa ngôn ngữ',
    hint: 'Zero-Video-Gen <$0.50/tập (EN/JP/KR/ES)',
  },
  {
    value: 'music_trailer_beatsync',
    label: 'Trailer mùa mới / MV khớp nhịp BPM',
    hint: 'Nhạc Lyria 3.5 làm trục + Match-Cut Start/End Frame',
  },
];

const AUDIO_LABELS: Record<string, string> = {
  voiceover_first: 'Voiceover-First (TTS)',
  native_dialogue_hero: 'Native Dialogue ≤6s',
  silent_broll_music: 'Silent B-Roll + BGM',
  lyria_bpm_grid: 'Lyria BPM Grid',
};

export function CasesPage(): React.ReactElement {
  const channels = useStudioStore((s) => s.channels);
  const refreshWorkflows = useStudioStore((s) => s.refreshWorkflows);
  const setActiveWorkflowId = useStudioStore((s) => s.setActiveWorkflowId);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [blueprints, setBlueprints] = useState<CaseBlueprint[]>(CASE_BLUEPRINT_LIST);
  const [traps, setTraps] = useState(NO_GO_CLICKBAIT_TRAPS);

  // Smart Case Advisor state (5 questions)
  const [quiz, setQuiz] = useState<CaseAdvisorQuiz>({
    goal: 'character_series',
    continuityNeed: 'high',
    budgetTier: 'balanced',
    hasExistingMasterVideo: false,
    commercialProductFocus: false,
    targetMarketVietnam: true,
    rerollFactor: 2.2,
    durationSec: 60,
  });
  const [recommendation, setRecommendation] = useState<CaseRecommendationResult>(() =>
    recommendCase({
      goal: 'character_series',
      continuityNeed: 'high',
      budgetTier: 'balanced',
      hasExistingMasterVideo: false,
      commercialProductFocus: false,
      targetMarketVietnam: true,
      rerollFactor: 2.2,
      durationSec: 60,
    }),
  );
  const [recommending, setRecommending] = useState(false);

  // Unit-Economics Live Simulator state
  const [econReq, setEconReq] = useState<EconomicsRequest>({
    caseId: 'C4',
    durationSec: 60,
    episodeCount: 4,
    rerollFactor: 2.2,
    ugcHookCount: 5,
    ugcCtaCount: 2,
    pass2MasterRatio: 0.35,
    targetMarketVietnam: true,
  });
  const [econResult, setEconResult] = useState<SeriesEconomicsResult>(() =>
    calculateSeriesEconomics({
      caseId: 'C4',
      durationSec: 60,
      episodeCount: 4,
      rerollFactor: 2.2,
      ugcHookCount: 5,
      ugcCtaCount: 2,
      pass2MasterRatio: 0.35,
      targetMarketVietnam: true,
    }),
  );

  // Per-case Upstream Module #14 toggle & instantiation state
  const [attachUpstreamMap, setAttachUpstreamMap] = useState<Record<string, boolean>>({});
  const [instantiatingId, setInstantiatingId] = useState<CaseId | null>(null);
  const [targetChannelId, setTargetChannelId] = useState<string>('');

  useEffect(() => {
    if (!targetChannelId && channels[0]?.id) {
      setTargetChannelId(channels[0].id);
    }
  }, [channels, targetChannelId]);

  useEffect(() => {
    api
      .getCases()
      .then((res) => {
        if (res.cases.length > 0) setBlueprints(res.cases);
        if (res.noGoTraps.length > 0) setTraps(res.noGoTraps);
      })
      .catch(() => {
        // Fallback to static shared registry when API is booting
      });
  }, []);

  // Recompute economics live via API (with instant local shared calculation so sliders feel 60fps)
  useEffect(() => {
    setEconResult(calculateSeriesEconomics(econReq));
    const timer = window.setTimeout(() => {
      api
        .simulateEconomics(econReq)
        .then((res) => setEconResult(res))
        .catch(() => {
          // Local shared calculation already matches backend formula 1:1
        });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [econReq]);

  const handleRunAdvisor = async (): Promise<void> => {
    setRecommending(true);
    try {
      const res = await api.recommendCase(quiz);
      setRecommendation(res);
      setEconReq((prev) => ({
        ...prev,
        caseId: res.topPick.caseId,
        rerollFactor: quiz.rerollFactor,
        durationSec: quiz.durationSec,
        targetMarketVietnam: quiz.targetMarketVietnam,
      }));
    } catch {
      const local = recommendCase(quiz);
      setRecommendation(local);
      setEconReq((prev) => ({
        ...prev,
        caseId: local.topPick.caseId,
        rerollFactor: quiz.rerollFactor,
        durationSec: quiz.durationSec,
        targetMarketVietnam: quiz.targetMarketVietnam,
      }));
    } finally {
      setRecommending(false);
    }
  };

  const handleInstantiate = async (bp: CaseBlueprint, forceUpstream?: boolean): Promise<void> => {
    setInstantiatingId(bp.id);
    try {
      const attachUpstreamRefModule =
        bp.supportsUpstreamRefModule && Boolean(forceUpstream ?? attachUpstreamMap[bp.id]);
      const defaultParams: Record<string, unknown> = {};
      for (const f of bp.launchFields) {
        defaultParams[f.key] = f.defaultValue;
      }
      const selectedChannel = channels.find((c) => c.id === targetChannelId) ?? channels[0];
      const defaultSeries = selectedChannel?.series[0];
      const defaultEpisode = defaultSeries?.episodes[defaultSeries.episodes.length - 1];

      const wf = await api.instantiateCase(bp.id, {
        name: `${bp.id} · ${bp.name.split('/')[0]?.trim() ?? bp.id}${attachUpstreamRefModule ? ' (+Ref #14)' : ''}`,
        channelId: selectedChannel?.id,
        seriesId: defaultSeries?.id,
        episodeId: defaultEpisode?.id,
        attachUpstreamRefModule,
        launchParams: defaultParams,
      });

      await refreshWorkflows();
      setActiveWorkflowId(wf.id);
      pushToast({
        tone: 'success',
        title: `Đã khởi tạo Flow ${bp.id} (${wf.graph.nodes.length} node)`,
        description: attachUpstreamRefModule
          ? 'Đã gắn kèm Upstream Module #14 + Gate 1 Fact-Check.'
          : 'Đang mở canvas Flow Studio với topology thuần khiết.',
      });
      navigateTo('/studio', { workflowId: wf.id });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: `Không thể khởi tạo Case ${bp.id}`,
        description: err instanceof Error ? err.message : 'Vui lòng kiểm tra server API.',
      });
    } finally {
      setInstantiatingId(null);
    }
  };

  const selectedEconCase = useMemo(
    () => blueprints.find((b) => b.id === econReq.caseId) ?? blueprints[0],
    [blueprints, econReq.caseId],
  );

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-5">
      {/* Top 2-Column Interactive Workbench: Smart Case Advisor + Unit-Economics Simulator */}
      <section className="grid gap-5 xl:grid-cols-12">
        {/* Left: Smart Case Advisor Wizard (5 Questions) */}
        <div className="studio-panel flex flex-col rounded-xl p-5 xl:col-span-6">
          <div className="flex items-center justify-between gap-3 border-b border-[#1E2636] pb-3.5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/35 bg-cyan-500/10 text-cyan-300">
                <Compass className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Smart Case Advisor Wizard (5 tiêu chí trọng số)
                </h2>
                <p className="text-[11px] text-slate-400">
                  Chọn đúng 1 trong 6 Pure Expert Case Workflows — không gộp siêu-flow cồng kềnh
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleRunAdvisor()}
              disabled={recommending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-cyan-400 disabled:opacity-60"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{recommending ? 'Đang chấm điểm...' : 'Gợi ý Case tối ưu'}</span>
            </button>
          </div>

          <div className="mt-4 space-y-4">
            {/* Q1: Goal */}
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                1. Bài toán &amp; định dạng nội dung chính của kênh?
              </label>
              <div className="grid gap-2 sm:grid-cols-2">
                {GOAL_OPTIONS.map((opt) => {
                  const selected = quiz.goal === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        setQuiz((q) => ({
                          ...q,
                          goal: opt.value,
                          hasExistingMasterVideo:
                            opt.value === 'repurpose_existing_master' ? true : q.hasExistingMasterVideo,
                          commercialProductFocus:
                            opt.value === 'ecommerce_ads' ? true : q.commercialProductFocus,
                        }))
                      }
                      className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                        selected
                          ? 'border-cyan-500/60 bg-cyan-500/12 text-cyan-100'
                          : 'border-[#20293A] bg-[#0B0F17] text-slate-300 hover:border-[#32405B]'
                      }`}
                    >
                      <div className="text-xs font-medium">{opt.label}</div>
                      <div className="mt-0.5 text-[10px] text-slate-400">{opt.hint}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Q2 & Q3: Continuity + Budget */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  2. Mức độ cần khóa liên tục nhân vật / cốt truyện?
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { value: 'low', label: 'Thấp' },
                      { value: 'medium', label: 'Vừa' },
                      { value: 'high', label: 'Chặt (Series)' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setQuiz((q) => ({ ...q, continuityNeed: item.value }))}
                      className={`rounded-lg border py-1.5 text-xs font-medium ${
                        quiz.continuityNeed === item.value
                          ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-100'
                          : 'border-[#20293A] bg-[#0B0F17] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  3. Phân khúc ngân sách sản xuất mỗi tập?
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { value: 'ultra_low', label: 'Siêu tiết kiệm' },
                      { value: 'balanced', label: 'Cân bằng' },
                      { value: 'premium', label: 'Flagship 4K' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setQuiz((q) => ({ ...q, budgetTier: item.value }))}
                      className={`rounded-lg border py-1.5 text-xs font-medium ${
                        quiz.budgetTier === item.value
                          ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-100'
                          : 'border-[#20293A] bg-[#0B0F17] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Q4 & Q5: Boolean toggles */}
            <div className="grid gap-2.5 sm:grid-cols-3">
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#20293A] bg-[#0B0F17] px-3 py-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={quiz.hasExistingMasterVideo}
                  onChange={(e) => setQuiz((q) => ({ ...q, hasExistingMasterVideo: e.target.checked }))}
                  className="accent-cyan-400"
                />
                <span>4a. Đã có Master video</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#20293A] bg-[#0B0F17] px-3 py-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={quiz.commercialProductFocus}
                  onChange={(e) => setQuiz((q) => ({ ...q, commercialProductFocus: e.target.checked }))}
                  className="accent-cyan-400"
                />
                <span>4b. Bán hàng / Quảng cáo</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/8 px-3 py-2 text-xs text-amber-200">
                <input
                  type="checkbox"
                  checked={quiz.targetMarketVietnam}
                  onChange={(e) => setQuiz((q) => ({ ...q, targetMarketVietnam: e.target.checked }))}
                  className="accent-amber-400"
                />
                <span>5. Thị trường Việt Nam</span>
              </label>
            </div>
          </div>

          {/* Recommendation Results (#1 Primary + #2 Runner-Up) */}
          <div className="mt-4 grid gap-3 border-t border-[#1E2636] pt-4 sm:grid-cols-2">
            {/* #1 Top Pick */}
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/8 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="rounded bg-emerald-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                  #1 KHUYẾN NGHỊ CHÍNH · {recommendation.topPick.caseId}
                </span>
                <span className="font-mono text-sm font-bold text-emerald-300 tabular-nums">
                  {recommendation.topPick.fitPercent}/100
                </span>
              </div>
              <div className="mt-1.5 text-xs font-semibold text-slate-100">
                {recommendation.topPick.vietnameseTitle}
              </div>
              <ul className="mt-2 space-y-1 text-[11px] text-slate-300">
                {recommendation.topPick.reasons.slice(0, 3).map((r, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[10px] text-emerald-300/90">
                  {recommendation.topPick.nodeCount} node · {recommendation.topPick.costRangeUsdLabel}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const bp = blueprints.find((b) => b.id === recommendation.topPick.caseId);
                    if (bp) void handleInstantiate(bp, recommendation.suggestAttachUpstreamModule14);
                  }}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  <span>Khởi tạo {recommendation.topPick.caseId}</span>
                  <ArrowRight className="h-3 w-3 shrink-0" />
                </button>
              </div>
            </div>

            {/* #2 Runner-Up */}
            <div className="rounded-xl border border-[#263147] bg-[#101520] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-300">
                  #2 PHƯƠNG ÁN PHỤ · {recommendation.runnerUp.caseId}
                </span>
                <span className="font-mono text-sm font-bold text-cyan-300 tabular-nums">
                  {recommendation.runnerUp.fitPercent}/100
                </span>
              </div>
              <div className="mt-1.5 text-xs font-semibold text-slate-200">
                {recommendation.runnerUp.vietnameseTitle}
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                {recommendation.runnerUp.reasons[0]}
              </p>
              <div className="mt-2 rounded-lg border border-[#1E2738] bg-[#0A0E16] p-2 text-[10px] text-slate-400">
                <strong className="text-cyan-300">Module #14:</strong> {recommendation.upstreamReason}
              </div>
            </div>
          </div>
        </div>

        {/* Right: Unit-Economics Live Simulator */}
        <div className="studio-panel flex flex-col rounded-xl p-5 xl:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2636] pb-3.5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-emerald-300">
                <Calculator className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-100">
                  Mô Phỏng Chi Phí Thực Tế (Bảng giá T12/2026)
                </h2>
                <p className="text-[11px] text-slate-400">
                  So sánh Google Flow Credits vs Omni Flash vs Vertex Veo 3.1 + 2 đường Pass-2 của C4
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 rounded-lg border border-[#222B3D] bg-[#0A0D14] p-1">
              {(['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] as CaseId[]).map((cid) => (
                <button
                  key={cid}
                  type="button"
                  onClick={() => setEconReq((r) => ({ ...r, caseId: cid }))}
                  className={`rounded-md px-2 py-1 font-mono text-[11px] font-semibold transition-colors ${
                    econReq.caseId === cid
                      ? 'bg-cyan-500 text-slate-950'
                      : 'text-slate-400 hover:bg-[#161D2B] hover:text-slate-200'
                  }`}
                >
                  {cid}
                </button>
              ))}
            </div>
          </div>

          {/* Sliders & Controls */}
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="studio-well rounded-lg p-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400">Hệ số Re-roll</span>
                <span className="font-mono font-semibold text-cyan-300 tabular-nums">
                  {econReq.rerollFactor.toFixed(1)}x
                </span>
              </div>
              <input
                type="range"
                min={1.5}
                max={3.5}
                step={0.1}
                value={econReq.rerollFactor}
                onChange={(e) => setEconReq((r) => ({ ...r, rerollFactor: Number(e.target.value) }))}
                className="mt-2 w-full accent-cyan-400"
              />
              <div className="mt-0.5 flex justify-between font-mono text-[9px] text-slate-500">
                <span>1.5x</span>
                <span>2.5x</span>
                <span>3.5x</span>
              </div>
            </div>

            <div className="studio-well rounded-lg p-3">
              <label className="block text-[11px] text-slate-400">Thời lượng mỗi tập</label>
              <select
                value={econReq.durationSec}
                onChange={(e) => setEconReq((r) => ({ ...r, durationSec: Number(e.target.value) }))}
                className="mt-1.5 w-full rounded border border-[#253045] bg-[#0D111A] px-2 py-1 font-mono text-xs text-slate-100"
              >
                <option value={20}>20 giây (UGC Ad)</option>
                <option value={45}>45 giây (Trailer)</option>
                <option value={60}>60 giây (Shorts / tập)</option>
                <option value={120}>120 giây (Doc 2p)</option>
                <option value={180}>180 giây (Doc 3p)</option>
              </select>
            </div>

            <div className="studio-well rounded-lg p-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400">Số tập / đợt</span>
                <span className="font-mono font-semibold text-slate-200 tabular-nums">
                  {econReq.episodeCount} tập
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={12}
                step={1}
                value={econReq.episodeCount}
                onChange={(e) => setEconReq((r) => ({ ...r, episodeCount: Number(e.target.value) }))}
                className="mt-2 w-full accent-emerald-400"
              />
              <div className="mt-0.5 flex items-center justify-between text-[10px] text-slate-500">
                <span>Baseline Veo 4K:</span>
                <span className="font-mono text-rose-400 tabular-nums">
                  ${econResult.naiveVeoStd4kPerEpisodeUsd.toFixed(2)}/tập
                </span>
              </div>
            </div>
          </div>

          {/* C4 Two-Path Pass-2 Explicit Comparison */}
          {econResult.c4Pass2Comparison && (
            <div className="mt-3 rounded-xl border border-cyan-500/35 bg-cyan-500/6 p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-cyan-200">
                <span>C4 Minh Bạch 2 Đường Pass-2 (Sau Pass 1 Proxy 360p: ${econResult.c4Pass2Comparison.pass1ProxyUsd.toFixed(2)})</span>
                <span className="font-mono text-[11px] text-emerald-300 tabular-nums">
                  Chênh lệch 1080p: +${econResult.c4Pass2Comparison.costDelta1080pUsd.toFixed(2)}
                </span>
              </div>
              <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
                <div className="rounded-lg border border-emerald-500/35 bg-[#0C1414] p-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-emerald-300">Path 2A · Omni Upscale</span>
                    <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] text-emerald-200">
                      ~{econResult.c4Pass2Comparison.pathAOmniStandaloneUpscale.pass2RerollMultiplier.toFixed(1)}x
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-3 font-mono tabular-nums">
                    <span className="text-base font-bold text-white">
                      ${econResult.c4Pass2Comparison.pathAOmniStandaloneUpscale.totalPerEpisode1080pUsd.toFixed(2)}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      1080p · 4K: ${econResult.c4Pass2Comparison.pathAOmniStandaloneUpscale.totalPerEpisode4kUsd.toFixed(2)}
                    </span>
                  </div>
                  <p className="mt-1 text-[10px] text-emerald-200/80">
                    Giữ nguyên chuyển động gốc từ bản nháp 360p — không mất thêm re-roll.
                  </p>
                </div>

                <div className="rounded-lg border border-amber-500/35 bg-[#16120B] p-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-amber-300">Path 2B · Cross-Model Veo</span>
                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-200">
                      {econResult.c4Pass2Comparison.pathBVertexVeoKeyframeRerender.pass2RerollMultiplier.toFixed(1)}x re-roll
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-3 font-mono tabular-nums">
                    <span className="text-base font-bold text-white">
                      ${econResult.c4Pass2Comparison.pathBVertexVeoKeyframeRerender.totalPerEpisode1080pUsd.toFixed(2)}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      1080p · 4K: ${econResult.c4Pass2Comparison.pathBVertexVeoKeyframeRerender.totalPerEpisode4kUsd.toFixed(2)}
                    </span>
                  </div>
                  <p className="mt-1 text-[10px] text-amber-200/80">
                    Nhảy chéo sang Veo Std phải khóa Keyframe &amp; tính rõ hệ số 1.5x re-roll Pha 2.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* C3 Matrix Summary */}
          {econResult.c3MatrixSummary && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/8 px-3 py-2 text-xs">
              <span className="text-emerald-200">
                Ma trận Cartesian <strong>{econResult.c3MatrixSummary.totalVariants} biến thể ad</strong> chỉ render{' '}
                <strong className="font-mono tabular-nums">{econResult.c3MatrixSummary.renderedSecondsMatrix}s</strong> thay vì{' '}
                <strong className="font-mono tabular-nums">{econResult.c3MatrixSummary.renderedSecondsNaive}s</strong>
              </span>
              <span className="rounded bg-emerald-500/20 px-2 py-0.5 font-mono text-xs font-bold text-emerald-300 tabular-nums">
                Tiết kiệm {econResult.c3MatrixSummary.matrixSavingsPct}%
              </span>
            </div>
          )}

          {/* Path Comparison Table */}
          <div className="mt-3 overflow-x-auto rounded-lg border border-[#1E2636]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1E2636] bg-[#0B0F17] text-[11px] text-slate-400">
                <tr>
                  <th className="px-3 py-2 font-medium">Đường sinh video ({selectedEconCase?.id})</th>
                  <th className="px-3 py-2 text-right font-medium">USD / tập</th>
                  <th className="px-3 py-2 text-right font-medium">{econReq.episodeCount} tập</th>
                  <th className="px-3 py-2 text-right font-medium">So với Veo 4K</th>
                  <th className="px-3 py-2 text-right font-medium">Watermark VN</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A2130]">
                {econResult.paths.map((p) => {
                  const isBest = p.id === econResult.recommendedPathId;
                  return (
                    <tr key={p.id} className={isBest ? 'bg-cyan-500/6' : 'bg-[#0E1117]'}>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1.5 font-medium text-slate-100">
                          {isBest && (
                            <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold text-cyan-300">
                              TỐI ƯU
                            </span>
                          )}
                          <span>{p.label}</span>
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-400">{p.notes}</div>
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold text-slate-100 tabular-nums">
                        ${p.perEpisodeUsd.toFixed(2)}
                        {p.flowCreditsPerEpisode > 0 && (
                          <div className="text-[10px] font-normal text-amber-300">
                            ~{p.flowCreditsPerEpisode} cr
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-300 tabular-nums">
                        ${p.seriesTotalUsd.toFixed(2)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold text-emerald-400 tabular-nums">
                        -{p.savingsVsNaiveVeo4kPct.toFixed(0)}%
                      </td>
                      <td className="px-3 py-2 text-right">
                        {p.vnCommercialClean ? (
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                            <ShieldCheck className="h-3 w-3" /> Sạch
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                            <AlertTriangle className="h-3 w-3" /> Khóa VN
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* VN Visible Watermark Lock Advisory */}
          {econResult.vnWatermarkNotice && (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{PRICING_2026.vnVisibleWatermarkWarning}</span>
            </div>
          )}
        </div>
      </section>

      {/* 6 Pure Expert Case Blueprint Cards */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              6 Pure Expert Case Workflows Độc Lập (C1–C6)
            </h2>
            <p className="text-xs text-slate-400">
              Mỗi Case có topology DAG riêng (6–11 node), preset Audio/Compliance riêng và xuất file <code className="font-mono text-cyan-300">n8n-workflow.json</code> riêng.
            </p>
          </div>
          {channels.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-400">Gắn kênh mặc định khi khởi tạo:</span>
              <select
                value={targetChannelId}
                onChange={(e) => setTargetChannelId(e.target.value)}
                className="rounded-lg border border-[#253045] bg-[#0F131C] px-2.5 py-1.5 text-xs text-slate-100"
              >
                {channels.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.name} ({ch.defaultAspectRatio})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {blueprints.map((bp) => {
            const isRecommended = recommendation.topPick.caseId === bp.id;
            const isRunnerUp = recommendation.runnerUp.caseId === bp.id;
            const upstreamOn = Boolean(attachUpstreamMap[bp.id]);
            const effectiveNodes = bp.nodeCount + (upstreamOn ? 2 : 0);

            return (
              <article
                key={bp.id}
                className={`flex flex-col rounded-xl border p-4 transition-colors ${
                  isRecommended
                    ? 'border-emerald-500/50 bg-[#10181A]'
                    : isRunnerUp
                      ? 'border-cyan-500/35 bg-[#101520]'
                      : 'border-[#212A3B] bg-[#10141D] hover:border-[#32405A]'
                }`}
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-cyan-500/35 bg-cyan-500/12 font-mono text-xs font-bold text-cyan-300">
                      {bp.id}
                    </span>
                    <div>
                      <h3 className="text-sm font-semibold leading-snug text-slate-100">
                        {bp.vietnameseTitle.replace(/^C\d:\s*/, '')}
                      </h3>
                      <div className="font-mono text-[10px] text-slate-500">{bp.slug}</div>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {isRecommended && (
                      <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                        Advisor #1
                      </span>
                    )}
                    {!bp.usesVideoGeneration && (
                      <span className="rounded-full bg-cyan-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-cyan-200">
                        Zero-Video-Gen
                      </span>
                    )}
                    {bp.isParallel && (
                      <span className="rounded-full bg-violet-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-violet-200">
                        Parallel Fan-Out
                      </span>
                    )}
                  </div>
                </div>

                <p className="mt-2.5 text-xs leading-relaxed text-slate-300">{bp.tagline}</p>

                {/* Mini DAG Preview */}
                <div className="mt-3">
                  <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
                    <span className="flex items-center gap-1">
                      <GitBranch className="h-3 w-3 text-cyan-400" />
                      Mini DAG Topology
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-slate-200 tabular-nums">
                      {effectiveNodes} node
                    </span>
                  </div>
                  <MiniDagPreview blueprint={bp} />
                  <p className="mt-1.5 text-[10px] leading-relaxed text-slate-400">
                    {bp.topologySummary}
                  </p>
                </div>

                {/* Preset Badges */}
                <div className="mt-3 flex flex-wrap gap-1.5 text-[10px]">
                  <span className="inline-flex items-center gap-1 rounded border border-[#253045] bg-[#0B0F17] px-2 py-0.5 font-mono text-slate-300">
                    <Volume2 className="h-3 w-3 text-teal-400" />
                    {AUDIO_LABELS[bp.defaultAudioMode] ?? bp.defaultAudioMode}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded border border-[#253045] bg-[#0B0F17] px-2 py-0.5 font-mono text-slate-300">
                    <Layers className="h-3 w-3 text-violet-400" />
                    {bp.defaultAspectRatio}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-500/8 px-2 py-0.5 font-mono text-emerald-300">
                    <Zap className="h-3 w-3" />
                    {bp.costRangeUsdLabel}
                  </span>
                </div>

                {/* Guardrails */}
                <div className="mt-3 space-y-1 border-t border-[#1C2434] pt-2.5 text-[11px] text-slate-400">
                  {bp.complianceGuardrails.slice(0, 2).map((rule, idx) => (
                    <div key={idx} className="flex items-start gap-1.5">
                      <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                      <span>{rule}</span>
                    </div>
                  ))}
                </div>

                {/* Upstream Module #14 Toggle (for C1/C2/C3/C6) */}
                <div className="mt-auto pt-3">
                  {bp.supportsUpstreamRefModule ? (
                    <label className="mb-2.5 flex cursor-pointer items-center justify-between rounded-lg border border-cyan-500/25 bg-cyan-500/6 px-2.5 py-2 text-[11px]">
                      <span className="flex items-center gap-2 text-cyan-200">
                        <input
                          type="checkbox"
                          checked={upstreamOn}
                          onChange={(e) =>
                            setAttachUpstreamMap((m) => ({ ...m, [bp.id]: e.target.checked }))
                          }
                          className="accent-cyan-400"
                        />
                        <span>Gắn Upstream Module #14 (+Gate 1 Fact-Check)</span>
                      </span>
                      <span className="font-mono text-[10px] text-cyan-300">+2 node</span>
                    </label>
                  ) : (
                    <div className="mb-2.5 rounded-lg border border-[#1E2636] bg-[#0B0E15] px-2.5 py-2 text-[11px] text-slate-500">
                      Case {bp.id} chạy trực tiếp không gắn Upstream Module #14
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={instantiatingId === bp.id}
                      onClick={() => void handleInstantiate(bp)}
                      className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-cyan-400 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5 shrink-0 fill-current" />
                      <span>
                        {instantiatingId === bp.id
                          ? 'Đang khởi tạo...'
                          : 'Khởi tạo Flow theo Case này'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEconReq((r) => ({ ...r, caseId: bp.id }))}
                      title="Nạp Case này vào bảng tính kinh tế"
                      className="rounded-lg border border-[#253045] bg-[#141A26] px-2.5 py-2 text-xs text-slate-300 hover:border-cyan-500/40 hover:text-cyan-200"
                    >
                      <Calculator className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Explicit 3 NO-GO Clickbait Traps Warning Card */}
      <section className="rounded-xl border border-rose-500/35 bg-[#190D12] p-5">
        <div className="flex items-center gap-2.5 border-b border-rose-500/20 pb-3">
          <AlertOctagon className="h-5 w-5 text-rose-400" />
          <div>
            <h2 className="text-sm font-semibold text-rose-100">
              3 &ldquo;Bẫy Workflow Clickbait&rdquo; Bị Cấm Tuyệt Đối (NO-GO Policy Guard)
            </h2>
            <p className="text-xs text-rose-200/70">
              Các mô hình trên mạng xã hội có nguy cơ khóa kênh, tắt kiếm tiền YPP hoặc phạt FTC &gt;$50,000 — đã bị loại khỏi thư viện sản xuất.
            </p>
          </div>
        </div>

        <div className="mt-4 grid gap-3.5 lg:grid-cols-3">
          {traps.map((trap) => (
            <div
              key={trap.id}
              className="flex flex-col rounded-xl border border-rose-500/25 bg-[#120A0E] p-4"
            >
              <div className="flex items-center gap-2">
                <span className="rounded bg-rose-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-300">
                  NO-GO
                </span>
                <ShieldAlert className="h-4 w-4 text-rose-400" />
              </div>
              <h3 className="mt-2 text-xs font-semibold text-rose-100">{trap.title}</h3>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">
                {trap.whyDangerous}
              </p>
              <div className="mt-2 rounded-md border border-rose-500/20 bg-rose-500/8 px-2.5 py-1.5 text-[11px] font-medium text-rose-200">
                Hậu quả: {trap.legalOrCostImpact}
              </div>
              <div className="mt-auto pt-3">
                <div className="text-[11px] text-emerald-300/90">{trap.safeAlternativeNote}</div>
                <button
                  type="button"
                  onClick={() => {
                    const bp = blueprints.find((b) => b.id === trap.safeAlternativeCaseId);
                    if (bp) void handleInstantiate(bp);
                  }}
                  className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-300 hover:text-cyan-200"
                >
                  <span>Chuyển sang phương án an toàn {trap.safeAlternativeCaseId}</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
