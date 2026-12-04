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
  type NodeGroup,
  type SeriesEconomicsResult,
} from '@shared/index';
import { api } from '@/lib/api';
import { navigateTo } from '@/lib/router';
import { useStudioStore } from '@/lib/store';

/** Signal Orange / DSS categorical palette for Mini DAG nodes without importing @xyflow/react into /cases. */
const MINI_DAG_GROUP_STROKE: Record<NodeGroup, string> = {
  trigger: '#FF5A1F',
  upstream: '#0EA5E9',
  creative: '#8B5CF6',
  visual: '#EA580C',
  audio: '#0F766E',
  generation: '#F59E0B',
  qa_gate: '#EF4444',
  postprod: '#10B981',
  distribution: '#475569',
};

function MiniDagPreview({ blueprint }: { blueprint: CaseBlueprint }): React.ReactElement {
  const { nodes, edges } = blueprint.defaultGraph;
  const xs = nodes.map((n) => n.position.x);
  const ys = nodes.map((n) => n.position.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs, minX + 100);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys, minY + 100);

  const width = 360;
  const height = 88;
  const padX = 20;
  const padY = 18;

  const scaleX = (x: number): number =>
    padX + ((x - minX) / Math.max(1, maxX - minX)) * (width - padX * 2);
  const scaleY = (y: number): number => {
    if (maxY - minY < 10) return height / 2;
    return padY + ((y - minY) / (maxY - minY)) * (height - padY * 2);
  };

  const posMap = new Map(nodes.map((n) => [n.id, { x: scaleX(n.position.x), y: scaleY(n.position.y) }]));

  return (
    <div className="rounded-[10px] border border-[#E2E8F0] bg-white/70 px-3 py-2.5">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-[88px] w-full overflow-visible">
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
              stroke={isEscalate ? '#F59E0B' : '#475569'}
              strokeWidth={isEscalate ? 2.2 : 1.8}
              strokeDasharray={isEscalate ? '4 3' : undefined}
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
                r={6.5}
                fill="#FFFFFF"
                stroke={MINI_DAG_GROUP_STROKE[cat.group]}
                strokeWidth={2.5}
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

  // Per-case Upstream Module #14 toggle & explicit Channel / Series / Episode binding (never hijacks channels[0]!)
  const [attachUpstreamMap, setAttachUpstreamMap] = useState<Record<string, boolean>>({});
  const [instantiatingId, setInstantiatingId] = useState<CaseId | null>(null);
  const [targetChannelId, setTargetChannelId] = useState<string>('');
  const [targetSeriesId, setTargetSeriesId] = useState<string>('');
  const [targetEpisodeId, setTargetEpisodeId] = useState<string>('');

  const selectedTargetChannel = useMemo(
    () => channels.find((c) => c.id === targetChannelId) ?? null,
    [channels, targetChannelId],
  );
  const selectedTargetSeries = useMemo(
    () => selectedTargetChannel?.series.find((s) => s.id === targetSeriesId) ?? null,
    [selectedTargetChannel, targetSeriesId],
  );

  // Clear stale selection if channel/series was deleted
  useEffect(() => {
    if (targetChannelId && !channels.some((c) => c.id === targetChannelId)) {
      setTargetChannelId('');
      setTargetSeriesId('');
      setTargetEpisodeId('');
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
      const selectedChannel = targetChannelId
        ? channels.find((c) => c.id === targetChannelId)
        : undefined;
      const selectedSeries = targetSeriesId
        ? selectedChannel?.series.find((s) => s.id === targetSeriesId)
        : selectedChannel?.series[0];
      const selectedEpisode = targetEpisodeId
        ? selectedSeries?.episodes.find((e) => e.id === targetEpisodeId)
        : selectedSeries?.episodes[selectedSeries.episodes.length - 1];

      const wf = await api.instantiateCase(bp.id, {
        name: `${bp.id} · ${bp.name.split('/')[0]?.trim() ?? bp.id}${attachUpstreamRefModule ? ' (+Ref #14)' : ''}`,
        channelId: selectedChannel?.id,
        seriesId: selectedSeries?.id,
        episodeId: selectedEpisode?.id,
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
    <div className="w-full space-y-6 font-sans text-[#0F172A]">
      {/* Top Hero Bento: Smart Case Advisor (5 cols) + Unit-Economics Simulator (7 cols) */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left: Smart Case Advisor Wizard (5 Questions) */}
        <div className="glass-card flex flex-col p-6 xl:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
                <Compass className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
                  Smart Case Advisor Wizard
                </h2>
                <p className="text-[15px] leading-snug text-[#475569]">
                  5 tiêu chí trọng số — chọn đúng 1 trong 6 Pure Expert Workflows
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleRunAdvisor()}
              disabled={recommending}
              className="btn-primary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2.5 text-[15px]"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span>{recommending ? 'Đang chấm điểm...' : 'Gợi ý Case tối ưu'}</span>
            </button>
          </div>

          <div className="mt-5 space-y-5">
            {/* Q1: Goal */}
            <div>
              <label className="mb-2 block text-[15px] font-semibold text-[#0F172A]">
                1. Bài toán &amp; định dạng nội dung chính của kênh?
              </label>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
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
                      className={`rounded-[10px] border px-3.5 py-3 text-left transition-all ${
                        selected
                          ? 'border-[#FF5A1F] bg-[#FFF7ED] text-[#0F172A] shadow-sm ring-1 ring-[#FF5A1F]/25'
                          : 'border-[#E2E8F0] bg-white/80 text-[#0F172A] hover:border-[#FDBA74] hover:bg-white'
                      }`}
                    >
                      <div className="text-[15px] font-semibold leading-snug text-[#0F172A]">
                        {opt.label}
                      </div>
                      <div className="mt-1 text-[13.5px] leading-snug text-[#475569]">{opt.hint}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Q2 & Q3: Continuity + Budget */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-2 block text-[15px] font-semibold text-[#0F172A]">
                  2. Mức độ khóa liên tục nhân vật?
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { value: 'low', label: 'Thấp' },
                      { value: 'medium', label: 'Vừa' },
                      { value: 'high', label: 'Chặt' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setQuiz((q) => ({ ...q, continuityNeed: item.value }))}
                      className={`min-h-[42px] rounded-[8px] border px-2.5 py-2 text-[14.5px] font-semibold transition-colors ${
                        quiz.continuityNeed === item.value
                          ? 'border-[#EA580C] bg-[#FF5A1F] text-white shadow-sm'
                          : 'border-[#E2E8F0] bg-white/85 text-[#475569] hover:border-[#FDBA74] hover:bg-[#FFF7ED] hover:text-[#C2410C]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-2 block text-[15px] font-semibold text-[#0F172A]">
                  3. Phân khúc ngân sách / tập?
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { value: 'ultra_low', label: 'Tiết kiệm' },
                      { value: 'balanced', label: 'Cân bằng' },
                      { value: 'premium', label: 'Flagship' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setQuiz((q) => ({ ...q, budgetTier: item.value }))}
                      className={`min-h-[42px] rounded-[8px] border px-2.5 py-2 text-[14.5px] font-semibold transition-colors ${
                        quiz.budgetTier === item.value
                          ? 'border-[#EA580C] bg-[#FF5A1F] text-white shadow-sm'
                          : 'border-[#E2E8F0] bg-white/85 text-[#475569] hover:border-[#FDBA74] hover:bg-[#FFF7ED] hover:text-[#C2410C]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Q4 & Q5: Boolean toggles */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-[10px] border border-[#E2E8F0] bg-white/85 px-3.5 py-2.5 text-[14px] font-medium text-[#0F172A] transition-colors hover:border-[#FDBA74]">
                <input
                  type="checkbox"
                  checked={quiz.hasExistingMasterVideo}
                  onChange={(e) => setQuiz((q) => ({ ...q, hasExistingMasterVideo: e.target.checked }))}
                  className="h-[18px] w-[18px] shrink-0 rounded-[4px] accent-[#FF5A1F]"
                />
                <span>4a. Có sẵn Master</span>
              </label>
              <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-[10px] border border-[#E2E8F0] bg-white/85 px-3.5 py-2.5 text-[14px] font-medium text-[#0F172A] transition-colors hover:border-[#FDBA74]">
                <input
                  type="checkbox"
                  checked={quiz.commercialProductFocus}
                  onChange={(e) => setQuiz((q) => ({ ...q, commercialProductFocus: e.target.checked }))}
                  className="h-[18px] w-[18px] shrink-0 rounded-[4px] accent-[#FF5A1F]"
                />
                <span>4b. Bán hàng / Ads</span>
              </label>
              <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED]/95 px-3.5 py-2.5 text-[14px] font-semibold text-[#C2410C] transition-colors hover:border-[#FDBA74]">
                <input
                  type="checkbox"
                  checked={quiz.targetMarketVietnam}
                  onChange={(e) => setQuiz((q) => ({ ...q, targetMarketVietnam: e.target.checked }))}
                  className="h-[18px] w-[18px] shrink-0 rounded-[4px] accent-[#FF5A1F]"
                />
                <span>5. Thị trường VN</span>
              </label>
            </div>
          </div>

          {/* Recommendation Results (#1 Primary with Border Beam + #2 Runner-Up) */}
          <div className="mt-5 grid grid-cols-1 gap-4 border-t border-[#E2E8F0] pt-5 sm:grid-cols-2">
            {/* #1 Top Pick */}
            <div className="border-beam flex flex-col p-4">
              <div className="relative z-[2] flex h-full flex-col">
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-1 font-mono text-[13px] font-bold text-[#C2410C]">
                    #1 KHUYẾN NGHỊ · {recommendation.topPick.caseId}
                  </span>
                  <span className="font-mono text-base font-bold text-[#047857] tabular-nums">
                    {recommendation.topPick.fitPercent}/100
                  </span>
                </div>
                <h3 className="mt-2.5 font-display text-[1.125rem] font-bold leading-snug text-[#0F172A]">
                  {recommendation.topPick.vietnameseTitle}
                </h3>
                <ul className="mt-2.5 space-y-1.5 text-[14px] leading-relaxed text-[#475569]">
                  {recommendation.topPick.reasons.slice(0, 3).map((r, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#10B981]" />
                      <span>{r}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4">
                  <span className="font-mono text-[13.5px] font-semibold text-[#047857] tabular-nums">
                    {recommendation.topPick.nodeCount} node · {recommendation.topPick.costRangeUsdLabel}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const bp = blueprints.find((b) => b.id === recommendation.topPick.caseId);
                      if (bp) void handleInstantiate(bp, recommendation.suggestAttachUpstreamModule14);
                    }}
                    className="btn-primary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
                  >
                    <span>Khởi tạo {recommendation.topPick.caseId}</span>
                    <ArrowRight className="h-4 w-4 shrink-0" />
                  </button>
                </div>
              </div>
            </div>

            {/* #2 Runner-Up */}
            <div className="flex flex-col rounded-[12px] border border-[#E2E8F0] bg-white/80 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 font-mono text-[13px] font-bold text-[#475569]">
                  #2 PHƯƠNG ÁN PHỤ · {recommendation.runnerUp.caseId}
                </span>
                <span className="font-mono text-base font-bold text-[#C2410C] tabular-nums">
                  {recommendation.runnerUp.fitPercent}/100
                </span>
              </div>
              <h3 className="mt-2.5 font-display text-[1.125rem] font-bold leading-snug text-[#0F172A]">
                {recommendation.runnerUp.vietnameseTitle}
              </h3>
              <p className="mt-2 text-[14.5px] leading-relaxed text-[#475569]">
                {recommendation.runnerUp.reasons[0]}
              </p>
              <div className="mt-auto pt-3">
                <div className="rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED]/90 p-3 text-[14px] leading-relaxed text-[#475569]">
                  <strong className="text-[#C2410C]">Module #14:</strong> {recommendation.upstreamReason}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Unit-Economics Live Simulator */}
        <div className="glass-card flex flex-col p-6 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]">
                <Calculator className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
                  Mô Phỏng Google Flow Credits &amp; Chi Phí (T12/2026)
                </h2>
                <p className="text-[15px] leading-snug text-[#475569]">
                  Đường #1 mặc định: Google Flow Credits (Pro/Ultra) · đối chiếu Official API Fallback &amp; 2 đường Pass-2 của C4
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 rounded-[10px] border border-[#E2E8F0] bg-[#F1F5F9]/85 p-1">
              {(['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] as CaseId[]).map((cid) => (
                <button
                  key={cid}
                  type="button"
                  onClick={() => setEconReq((r) => ({ ...r, caseId: cid }))}
                  className={`min-h-[38px] rounded-[8px] px-3 py-1.5 font-mono text-sm font-bold transition-colors ${
                    econReq.caseId === cid
                      ? 'bg-[#FF5A1F] text-white shadow-sm'
                      : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
                  }`}
                >
                  {cid}
                </button>
              ))}
            </div>
          </div>

          {/* Sliders & Controls */}
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-[10px] border border-[#E2E8F0] bg-white/75 p-4">
              <div className="flex items-center justify-between text-[14.5px]">
                <span className="font-semibold text-[#475569]">Hệ số Re-roll</span>
                <span className="font-mono text-base font-bold text-[#C2410C] tabular-nums">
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
                className="range-orange mt-3 w-full"
              />
              <div className="mt-1.5 flex justify-between font-mono text-[13px] font-medium text-[#475569] tabular-nums">
                <span>1.5x</span>
                <span>2.5x</span>
                <span>3.5x</span>
              </div>
            </div>

            <div className="rounded-[10px] border border-[#E2E8F0] bg-white/75 p-4">
              <label className="block text-[14.5px] font-semibold text-[#475569]">Thời lượng mỗi tập</label>
              <select
                value={econReq.durationSec}
                onChange={(e) => setEconReq((r) => ({ ...r, durationSec: Number(e.target.value) }))}
                className="input-control mt-2 min-h-[42px] w-full px-3.5 py-2 font-mono text-[14.5px] font-medium text-[#0F172A] tabular-nums"
              >
                <option value={20}>20 giây (UGC Ad)</option>
                <option value={45}>45 giây (Trailer)</option>
                <option value={60}>60 giây (Shorts / tập)</option>
                <option value={120}>120 giây (Doc 2p)</option>
                <option value={180}>180 giây (Doc 3p)</option>
              </select>
            </div>

            <div className="rounded-[10px] border border-[#E2E8F0] bg-white/75 p-4">
              <div className="flex items-center justify-between text-[14.5px]">
                <span className="font-semibold text-[#475569]">Số tập / đợt</span>
                <span className="font-mono text-base font-bold text-[#0F172A] tabular-nums">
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
                className="range-orange mt-3 w-full"
              />
              <div className="mt-1.5 flex items-center justify-between text-[13px] font-medium text-[#475569]">
                <span>Baseline Veo 4K:</span>
                <span className="font-mono font-bold text-[#B91C1C] tabular-nums">
                  ${econResult.naiveVeoStd4kPerEpisodeUsd.toFixed(2)}/tập
                </span>
              </div>
            </div>
          </div>

          {/* Google Flow Subscription Credits Reference Strip (T12/2026 VN) */}
          <div className="mt-4 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED]/75 p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[13.5px]">
              <span className="font-bold text-[#C2410C]">
                Định mức Google Flow Credits (Mặc định qua Chrome Side-Panel Extension)
              </span>
              <span className="font-mono text-[13px] font-semibold text-[#475569]">
                Veo Lite 5–10 cr/clip · Omni 360p 1 cr/s · Omni 720p 3 cr/s
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {PRICING_2026.googleFlowPlansVn.map((plan) => {
                const highlight = plan.id === 'ai_pro' || plan.id === 'ai_ultra_5x';
                return (
                  <div
                    key={plan.id}
                    className={`rounded-[8px] border px-2.5 py-2 font-mono tabular-nums ${
                      highlight
                        ? 'border-[#FDBA74] bg-white shadow-2xs'
                        : 'border-[#E2E8F0] bg-white/80'
                    }`}
                  >
                    <div className="truncate font-sans text-[13px] font-bold text-[#0F172A]">
                      {plan.name}
                    </div>
                    <div className="mt-0.5 text-[13.5px] font-bold text-[#C2410C]">
                      {plan.credits.toLocaleString('en-US')} cr/{plan.period === 'day' ? 'ngày' : 'tháng'}
                    </div>
                    <div className="text-[13px] text-[#475569]">
                      {plan.monthlyUsd === 0 ? 'Miễn phí' : `$${plan.monthlyUsd.toFixed(2)}/mo`}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* C4 Two-Path Pass-2 Explicit Comparison */}
          {econResult.c4Pass2Comparison && (
            <div className="mt-4 rounded-[12px] border border-[#BAE6FD] bg-[#F0F9FF]/85 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[15px] font-bold text-[#0369A1]">
                <span>
                  C4 Minh Bạch 2 Đường Pass-2 (Sau Pass 1 Proxy 360p:{' '}
                  <span className="font-mono tabular-nums">
                    ${econResult.c4Pass2Comparison.pass1ProxyUsd.toFixed(2)}
                  </span>
                  )
                </span>
                <span className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-1 font-mono text-[13.5px] font-bold text-[#047857] tabular-nums">
                  Chênh lệch 1080p: +${econResult.c4Pass2Comparison.costDelta1080pUsd.toFixed(2)}
                </span>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-[10px] border border-[#A7F3D0] bg-white/90 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[15px] font-bold text-[#047857]">Path 2A · Omni Upscale</span>
                    <span className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#047857] tabular-nums">
                      ~{econResult.c4Pass2Comparison.pathAOmniStandaloneUpscale.pass2RerollMultiplier.toFixed(1)}x
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-3 font-mono tabular-nums">
                    <span className="text-xl font-bold text-[#0F172A]">
                      ${econResult.c4Pass2Comparison.pathAOmniStandaloneUpscale.totalPerEpisode1080pUsd.toFixed(2)}
                    </span>
                    <span className="text-sm text-[#475569]">
                      1080p · 4K: ${econResult.c4Pass2Comparison.pathAOmniStandaloneUpscale.totalPerEpisode4kUsd.toFixed(2)}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[14px] leading-relaxed text-[#475569]">
                    Giữ nguyên chuyển động gốc từ bản nháp 360p — không mất thêm re-roll.
                  </p>
                </div>

                <div className="rounded-[10px] border border-[#FED7AA] bg-white/90 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[15px] font-bold text-[#C2410C]">Path 2B · Cross-Model Veo</span>
                    <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#C2410C] tabular-nums">
                      {econResult.c4Pass2Comparison.pathBVertexVeoKeyframeRerender.pass2RerollMultiplier.toFixed(1)}x re-roll
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-3 font-mono tabular-nums">
                    <span className="text-xl font-bold text-[#0F172A]">
                      ${econResult.c4Pass2Comparison.pathBVertexVeoKeyframeRerender.totalPerEpisode1080pUsd.toFixed(2)}
                    </span>
                    <span className="text-sm text-[#475569]">
                      1080p · 4K: ${econResult.c4Pass2Comparison.pathBVertexVeoKeyframeRerender.totalPerEpisode4kUsd.toFixed(2)}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[14px] leading-relaxed text-[#475569]">
                    Nhảy chéo sang Veo Std phải khóa Keyframe &amp; tính rõ hệ số 1.5x re-roll Pha 2.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* C3 Matrix Summary */}
          {econResult.c3MatrixSummary && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5]/90 px-4 py-3 text-[15px]">
              <span className="text-[#0F172A]">
                Ma trận Cartesian <strong className="font-mono tabular-nums">{econResult.c3MatrixSummary.totalVariants} biến thể ad</strong> chỉ render{' '}
                <strong className="font-mono text-[#047857] tabular-nums">{econResult.c3MatrixSummary.renderedSecondsMatrix}s</strong> thay vì{' '}
                <strong className="font-mono tabular-nums">{econResult.c3MatrixSummary.renderedSecondsNaive}s</strong>
              </span>
              <span className="rounded-[6px] border border-[#A7F3D0] bg-white px-3 py-1 font-mono text-sm font-bold text-[#047857] tabular-nums">
                Tiết kiệm {econResult.c3MatrixSummary.matrixSavingsPct}%
              </span>
            </div>
          )}

          {/* Path Comparison Table (Flow Credits #1 Primary + Official API Fallback) */}
          <div className="mt-4 overflow-x-auto rounded-[10px] border border-[#E2E8F0] bg-white/90">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-sm text-[#475569]">
                <tr>
                  <th className="px-4 py-3 font-semibold">Đường sinh video ({selectedEconCase?.id})</th>
                  <th className="px-4 py-3 text-right font-semibold">Credits / USD (tập)</th>
                  <th className="px-4 py-3 text-right font-semibold">{econReq.episodeCount} tập</th>
                  <th className="px-4 py-3 text-right font-semibold">So với Veo 4K</th>
                  <th className="px-4 py-3 text-right font-semibold">Watermark VN</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {econResult.paths.map((p) => {
                  const isBest = p.id === econResult.recommendedPathId;
                  const isFlowPath = p.track === 'flow_ui_bridge' || p.flowCreditsPerEpisode > 0;
                  const isApiFallback =
                    p.track === 'gemini_omni_api' || p.track === 'vertex_veo_api';
                  return (
                    <tr
                      key={p.id}
                      className={
                        isBest
                          ? 'bg-[#FFF7ED]/80 transition-colors hover:bg-[#FFF7ED]'
                          : 'bg-white/80 transition-colors hover:bg-[#F8FAFC]'
                      }
                    >
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-[#0F172A]">
                          {isBest && (
                            <span className="rounded-[6px] border border-[#EA580C] bg-[#FF5A1F] px-2 py-0.5 font-mono text-[13px] font-bold text-white">
                              {isFlowPath ? '#1 FLOW-FIRST' : 'TỐI ƯU'}
                            </span>
                          )}
                          {!isBest && isApiFallback && (
                            <span className="rounded-[6px] border border-[#BAE6FD] bg-[#F0F9FF] px-2 py-0.5 font-mono text-[13px] font-bold text-[#0369A1]">
                              API FALLBACK
                            </span>
                          )}
                          <span>{p.label}</span>
                        </div>
                        <div className="mt-0.5 text-[13.5px] leading-snug text-[#475569]">{p.notes}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-sm font-bold text-[#0F172A] tabular-nums">
                        {p.flowCreditsPerEpisode > 0 ? (
                          <>
                            <div className="text-[15px] font-bold text-[#C2410C]">
                              ~{p.flowCreditsPerEpisode} cr
                            </div>
                            <div className="text-[13px] font-medium text-[#475569]">
                              ~${p.perEpisodeUsd.toFixed(2)} quy đổi
                            </div>
                          </>
                        ) : (
                          <span>${p.perEpisodeUsd.toFixed(2)}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-sm font-medium text-[#475569] tabular-nums">
                        {p.flowCreditsPerEpisode > 0 ? (
                          <>
                            <div className="font-bold text-[#C2410C]">
                              ~{(p.flowCreditsPerEpisode * econReq.episodeCount).toLocaleString('en-US')} cr
                            </div>
                            <div className="text-[13px] text-[#475569]">
                              ~${p.seriesTotalUsd.toFixed(2)}
                            </div>
                          </>
                        ) : (
                          <span>${p.seriesTotalUsd.toFixed(2)}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-sm font-bold text-[#047857] tabular-nums">
                        -{p.savingsVsNaiveVeo4kPct.toFixed(0)}%
                      </td>
                      <td className="px-4 py-3 text-right">
                        {p.vnCommercialClean ? (
                          <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 text-[13px] font-semibold text-[#047857]">
                            <ShieldCheck className="h-4 w-4 shrink-0" /> Sạch
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-1 text-[13px] font-semibold text-[#C2410C]">
                            <AlertTriangle className="h-4 w-4 shrink-0" /> Khóa VN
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
            <div className="mt-4 flex items-start gap-3 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED]/95 px-4 py-3 text-[14.5px] leading-relaxed text-[#C2410C]">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#EA580C]" />
              <span>{PRICING_2026.vnVisibleWatermarkWarning}</span>
            </div>
          )}
        </div>
      </section>

      {/* 6 Pure Expert Case Blueprint Cards (100% full-width 3-col balanced rows) */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.4rem]">
              6 Pure Expert Case Workflows Độc Lập (C1–C6)
            </h2>
            <p className="mt-1 text-[15px] leading-relaxed text-[#475569]">
              Mỗi Case có topology DAG riêng (6–11 node), preset Audio/Compliance riêng và xuất file{' '}
              <code className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 font-mono text-[13.5px] font-semibold text-[#C2410C]">
                n8n-workflow.json
              </code>{' '}
              riêng.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 text-[14.5px]">
            <select
              value={targetChannelId}
              onChange={(e) => {
                const chId = e.target.value;
                setTargetChannelId(chId);
                const ch = channels.find((c) => c.id === chId);
                const firstSer = ch?.series[0];
                setTargetSeriesId(firstSer?.id ?? '');
                setTargetEpisodeId(firstSer?.episodes[firstSer.episodes.length - 1]?.id ?? '');
              }}
              aria-label="Chọn kênh gắn khi khởi tạo"
              className="input-control min-h-[42px] px-3 py-2 text-[14px] font-medium text-[#0F172A]"
            >
              <option value="">Không gắn kênh sẵn (Độc lập / Tự tạo bằng AI)</option>
              {channels.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  Kênh: {ch.name} ({ch.defaultAspectRatio})
                </option>
              ))}
            </select>

            {selectedTargetChannel && (
              <select
                value={targetSeriesId}
                onChange={(e) => {
                  const sId = e.target.value;
                  setTargetSeriesId(sId);
                  const ser = selectedTargetChannel.series.find((s) => s.id === sId);
                  setTargetEpisodeId(ser?.episodes[ser.episodes.length - 1]?.id ?? '');
                }}
                aria-label="Chọn Series gắn khi khởi tạo"
                className="input-control min-h-[42px] px-3 py-2 text-[14px] font-medium text-[#0F172A]"
              >
                <option value="">-- Chọn Series --</option>
                {selectedTargetChannel.series.map((ser) => (
                  <option key={ser.id} value={ser.id}>
                    Series: {ser.title}
                  </option>
                ))}
              </select>
            )}

            {selectedTargetSeries && selectedTargetSeries.episodes.length > 0 && (
              <select
                value={targetEpisodeId}
                onChange={(e) => setTargetEpisodeId(e.target.value)}
                aria-label="Chọn Tập gắn khi khởi tạo"
                className="input-control min-h-[42px] px-3 py-2 text-[14px] font-medium text-[#0F172A]"
              >
                <option value="">-- Tập mới nhất --</option>
                {selectedTargetSeries.episodes.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    Tập {ep.episodeNumber}: {ep.title}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => navigateTo('/autopilot')}
              className="btn-secondary min-h-[42px] shrink-0 whitespace-nowrap border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-2 text-[14px] text-[#C2410C]"
            >
              <Sparkles className="h-4 w-4 text-[#EA580C]" />
              <span>Tự tạo bằng AI Autopilot</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
          {blueprints.map((bp) => {
            const isRecommended = recommendation.topPick.caseId === bp.id;
            const isRunnerUp = recommendation.runnerUp.caseId === bp.id;
            const upstreamOn = Boolean(attachUpstreamMap[bp.id]);
            const effectiveNodes = bp.nodeCount + (upstreamOn ? 2 : 0);

            return (
              <article
                key={bp.id}
                className={
                  isRecommended
                    ? 'border-beam flex flex-col p-6'
                    : `glass-card glass-card-interactive flex flex-col p-6 ${
                        isRunnerUp ? 'ring-1 ring-[#FDBA74]' : ''
                      }`
                }
              >
                <div className="relative z-[2] flex h-full flex-col">
                  {/* Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] font-mono text-[15px] font-bold text-[#C2410C]">
                        {bp.id}
                      </span>
                      <div>
                        <h3 className="font-display text-[1.125rem] font-bold leading-snug text-[#0F172A]">
                          {bp.vietnameseTitle.replace(/^C\d:\s*/, '')}
                        </h3>
                        <div className="font-mono text-[13px] text-[#475569]">{bp.slug}</div>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      {isRecommended && (
                        <span className="rounded-[6px] border border-[#EA580C] bg-[#FF5A1F] px-2.5 py-0.5 font-mono text-[13px] font-bold text-white">
                          Advisor #1
                        </span>
                      )}
                      {bp.recommendedTrack === 'flow_ui_bridge' && (
                        <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                          Google Flow-First
                        </span>
                      )}
                      {!bp.usesVideoGeneration && (
                        <span className="rounded-[6px] border border-[#BAE6FD] bg-[#F0F9FF] px-2.5 py-0.5 font-mono text-[13px] font-semibold text-[#0369A1]">
                          Zero-Video-Gen
                        </span>
                      )}
                      {bp.isParallel && (
                        <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-0.5 font-mono text-[13px] font-semibold text-[#C2410C]">
                          Parallel Fan-Out
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="mt-3 text-[15px] leading-relaxed text-[#475569]">{bp.tagline}</p>

                  {/* Mini DAG Preview */}
                  <div className="mt-4">
                    <div className="mb-2 flex items-center justify-between text-[13.5px] text-[#475569]">
                      <span className="flex items-center gap-1.5 font-semibold">
                        <GitBranch className="h-4 w-4 text-[#EA580C]" />
                        Mini DAG Topology
                      </span>
                      <span className="font-mono text-sm font-bold text-[#0F172A] tabular-nums">
                        {effectiveNodes} node
                      </span>
                    </div>
                    <MiniDagPreview blueprint={bp} />
                    <p className="mt-2 text-[14px] leading-relaxed text-[#475569]">
                      {bp.topologySummary}
                    </p>
                  </div>

                  {/* Preset Badges */}
                  <div className="mt-4 flex flex-wrap gap-2 text-[13px]">
                    <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E2E8F0] bg-white/85 px-2.5 py-1 font-mono font-semibold text-[#0F172A]">
                      <Volume2 className="h-3.5 w-3.5 text-[#0EA5E9]" />
                      {AUDIO_LABELS[bp.defaultAudioMode] ?? bp.defaultAudioMode}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E2E8F0] bg-white/85 px-2.5 py-1 font-mono font-semibold text-[#0F172A]">
                      <Layers className="h-3.5 w-3.5 text-[#EA580C]" />
                      {bp.defaultAspectRatio}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 font-mono font-bold text-[#047857] tabular-nums">
                      <Zap className="h-3.5 w-3.5" />
                      {bp.costRangeUsdLabel}
                    </span>
                  </div>

                  {/* Guardrails */}
                  <div className="mt-4 space-y-2 border-t border-[#E2E8F0] pt-3.5 text-[14px] leading-relaxed text-[#475569]">
                    {bp.complianceGuardrails.slice(0, 2).map((rule, idx) => (
                      <div key={idx} className="flex items-start gap-2">
                        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#10B981]" />
                        <span>{rule}</span>
                      </div>
                    ))}
                  </div>

                  {/* Upstream Module #14 Toggle (for C1/C2/C3/C6) */}
                  <div className="mt-auto pt-4">
                    {bp.supportsUpstreamRefModule ? (
                      <label className="mb-3 flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED]/85 px-3.5 py-2.5 text-[14px] transition-colors hover:border-[#FDBA74]">
                        <span className="flex items-center gap-2.5 font-medium text-[#0F172A]">
                          <input
                            type="checkbox"
                            checked={upstreamOn}
                            onChange={(e) =>
                              setAttachUpstreamMap((m) => ({ ...m, [bp.id]: e.target.checked }))
                            }
                            className="h-[18px] w-[18px] shrink-0 rounded-[4px] accent-[#FF5A1F]"
                          />
                          <span>Gắn Upstream Module #14 (+Gate 1 Fact-Check)</span>
                        </span>
                        <span className="shrink-0 font-mono text-[13px] font-bold text-[#C2410C] tabular-nums">
                          +2 node
                        </span>
                      </label>
                    ) : (
                      <div className="mb-3 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC]/90 px-3.5 py-2.5 text-[14px] text-[#475569]">
                        Case {bp.id} chạy trực tiếp không gắn Upstream Module #14
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={instantiatingId === bp.id}
                        onClick={() => void handleInstantiate(bp)}
                        className="btn-primary min-h-[44px] flex-1 shrink-0 whitespace-nowrap px-4 py-2.5 text-[14.5px]"
                      >
                        <Play className="h-4 w-4 shrink-0 fill-current" />
                        <span>
                          {instantiatingId === bp.id
                            ? 'Đang khởi tạo...'
                            : 'Khởi tạo Flow'}
                        </span>
                      </button>
                      {(['C1', 'C2', 'C3', 'C6'] as CaseId[]).includes(bp.id) && (
                        <button
                          type="button"
                          onClick={() => navigateTo('/autopilot', { caseId: bp.id })}
                          title={`Mở AI Tạo Phim với preset Case ${bp.id}`}
                          className="btn-secondary min-h-[44px] shrink-0 whitespace-nowrap border-[#FED7AA] bg-[#FFF7ED] px-3 py-2 text-[14px] text-[#C2410C]"
                        >
                          <Sparkles className="h-4 w-4 text-[#EA580C]" />
                          <span>AI Tạo Phim</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setEconReq((r) => ({ ...r, caseId: bp.id }))}
                        title="Nạp Case này vào bảng tính kinh tế"
                        className="btn-secondary min-h-[44px] shrink-0 px-3 py-2.5"
                      >
                        <Calculator className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Explicit 3 NO-GO Clickbait Traps Warning Card (100% full-width 3-col grid) */}
      <section className="glass-card border-[#FECACA] p-6">
        <div className="flex items-center gap-3 border-b border-[#FECACA] pb-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]">
            <AlertOctagon className="h-6 w-6" />
          </div>
          <div>
            <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
              3 &ldquo;Bẫy Workflow Clickbait&rdquo; Bị Cấm Tuyệt Đối (NO-GO Policy Guard)
            </h2>
            <p className="mt-0.5 text-[15px] text-[#475569]">
              Các mô hình trên mạng xã hội có nguy cơ khóa kênh, tắt kiếm tiền YPP hoặc phạt FTC &gt;$50,000 — đã bị loại khỏi thư viện sản xuất.
            </p>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
          {traps.map((trap) => (
            <div
              key={trap.id}
              className="flex flex-col rounded-[12px] border border-[#FECACA] bg-white/85 p-5 shadow-sm"
            >
              <div className="flex items-center gap-2">
                <span className="rounded-[6px] border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#B91C1C]">
                  NO-GO
                </span>
                <ShieldAlert className="h-5 w-5 text-[#DC2626]" />
              </div>
              <h3 className="mt-3 font-display text-[1.125rem] font-bold leading-snug text-[#0F172A]">
                {trap.title}
              </h3>
              <p className="mt-2 text-[15px] leading-relaxed text-[#475569]">
                {trap.whyDangerous}
              </p>
              <div className="mt-3 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[14px] font-semibold text-[#B91C1C]">
                Hậu quả: {trap.legalOrCostImpact}
              </div>
              <div className="mt-auto pt-4">
                <div className="text-[14px] font-semibold text-[#047857]">{trap.safeAlternativeNote}</div>
                <button
                  type="button"
                  onClick={() => {
                    const bp = blueprints.find((b) => b.id === trap.safeAlternativeCaseId);
                    if (bp) void handleInstantiate(bp);
                  }}
                  className="mt-2.5 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[14.5px] font-bold text-[#C2410C] transition-colors hover:text-[#EA580C]"
                >
                  <span>Chuyển sang phương án an toàn {trap.safeAlternativeCaseId}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
