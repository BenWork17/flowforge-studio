import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  GitBranch,
  Layers,
  Play,
  ShieldCheck,
  Sparkles,
  Volume2,
  Zap,
} from 'lucide-react';
import {
  CASE_BLUEPRINT_LIST,
  NODE_CATALOG,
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
  const height = 76;
  const padX = 20;
  const padY = 16;

  const scaleX = (x: number): number =>
    padX + ((x - minX) / Math.max(1, maxX - minX)) * (width - padX * 2);
  const scaleY = (y: number): number => {
    if (maxY - minY < 10) return height / 2;
    return padY + ((y - minY) / (maxY - minY)) * (height - padY * 2);
  };

  const posMap = new Map(
    nodes.map((n) => [n.id, { x: scaleX(n.position.x), y: scaleY(n.position.y) }]),
  );

  return (
    <div className="rounded-[9px] border border-[#E2E8F0] bg-white/75 px-3 py-2">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-[72px] w-full overflow-visible">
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
              strokeWidth={isEscalate ? 2.1 : 1.7}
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
                r={6}
                fill="#FFFFFF"
                stroke={MINI_DAG_GROUP_STROKE[cat.group]}
                strokeWidth={2.4}
              />
              <title>{`${node.label} (${cat.type})`}</title>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const GOAL_OPTIONS: Array<{ value: CaseAdvisorQuiz['goal']; label: string }> = [
  { value: 'storytelling_doc', label: 'Kể chuyện / Tài liệu Audio-First' },
  { value: 'character_series', label: 'Phim ngắn nhiều tập giữ nhân vật' },
  { value: 'ecommerce_ads', label: 'Quảng cáo UGC / E-Commerce' },
  { value: 'flagship_cinematic', label: 'Flagship 1080p/4K điện ảnh' },
  { value: 'repurpose_existing_master', label: 'Tái chế Master 9:16 đa ngôn ngữ' },
  { value: 'music_trailer_beatsync', label: 'Trailer / MV khớp nhịp BPM' },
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
  const [toolsOpen, setToolsOpen] = useState(false);
  const [toolsTab, setToolsTab] = useState<'advisor' | 'economics'>('advisor');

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
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setEconResult(calculateSeriesEconomics(econReq));
    const timer = window.setTimeout(() => {
      api
        .simulateEconomics(econReq)
        .then((res) => setEconResult(res))
        .catch(() => {});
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
          : 'Đang mở canvas Flow Studio.',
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

  return (
    <div className="w-full space-y-5 font-sans text-[#0F172A]">
      {/* Top Bar: Binding Controls + Toggleable Advisor & Economics Drawer Trigger */}
      <section className="glass-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setToolsOpen((v) => !v)}
            className="btn-secondary min-h-[40px] border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-2 text-sm text-[#C2410C]"
          >
            <Compass className="h-4 w-4 text-[#EA580C]" />
            <span>Tư vấn Case &amp; Tính chi phí</span>
            {toolsOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => navigateTo('/autopilot')}
            className="btn-secondary min-h-[40px] px-3.5 py-2 text-sm"
          >
            <Sparkles className="h-4 w-4 text-[#EA580C]" />
            <span>Mở AI Tạo Phim</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
            className="input-control min-h-[40px] px-3 py-1.5 text-sm font-medium text-[#0F172A]"
          >
            <option value="">Độc lập (không gắn kênh sẵn)</option>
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
              className="input-control min-h-[40px] px-3 py-1.5 text-sm font-medium text-[#0F172A]"
            >
              <option value="">-- Series --</option>
              {selectedTargetChannel.series.map((ser) => (
                <option key={ser.id} value={ser.id}>
                  {ser.title}
                </option>
              ))}
            </select>
          )}

          {selectedTargetSeries && selectedTargetSeries.episodes.length > 0 && (
            <select
              value={targetEpisodeId}
              onChange={(e) => setTargetEpisodeId(e.target.value)}
              aria-label="Chọn Tập gắn khi khởi tạo"
              className="input-control min-h-[40px] px-3 py-1.5 text-sm font-medium text-[#0F172A]"
            >
              <option value="">-- Tập mới nhất --</option>
              {selectedTargetSeries.episodes.map((ep) => (
                <option key={ep.id} value={ep.id}>
                  Tập {ep.episodeNumber}: {ep.title}
                </option>
              ))}
            </select>
          )}
        </div>
      </section>

      {/* Collapsible Advisor + Economics Drawer */}
      {toolsOpen && (
        <section className="glass-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setToolsTab('advisor')}
                className={`min-h-[38px] cursor-pointer rounded-[8px] px-3.5 py-1.5 text-sm font-bold transition-colors ${
                  toolsTab === 'advisor'
                    ? 'bg-[#FF5A1F] text-white'
                    : 'border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <Compass className="mr-1.5 inline h-4 w-4" />
                Tư vấn chọn Case (5 tiêu chí)
              </button>
              <button
                type="button"
                onClick={() => setToolsTab('economics')}
                className={`min-h-[38px] cursor-pointer rounded-[8px] px-3.5 py-1.5 text-sm font-bold transition-colors ${
                  toolsTab === 'economics'
                    ? 'bg-[#FF5A1F] text-white'
                    : 'border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <Calculator className="mr-1.5 inline h-4 w-4" />
                Tính chi phí &amp; Credits ({econReq.caseId})
              </button>
            </div>
            <button
              type="button"
              onClick={() => setToolsOpen(false)}
              className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]"
            >
              Thu gọn
            </button>
          </div>

          {toolsTab === 'advisor' ? (
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
              <div className="space-y-4 xl:col-span-7">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {GOAL_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        setQuiz((q) => ({
                          ...q,
                          goal: opt.value,
                          hasExistingMasterVideo:
                            opt.value === 'repurpose_existing_master'
                              ? true
                              : q.hasExistingMasterVideo,
                          commercialProductFocus:
                            opt.value === 'ecommerce_ads' ? true : q.commercialProductFocus,
                        }))
                      }
                      className={`cursor-pointer rounded-[9px] border px-3 py-2.5 text-left text-sm font-semibold transition-all ${
                        quiz.goal === opt.value
                          ? 'border-[#FF5A1F] bg-[#FFF7ED] text-[#C2410C]'
                          : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#FDBA74]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <div className="mb-1.5 text-[13.5px] font-semibold text-[#475569]">
                      Khóa liên tục nhân vật
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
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
                          className={`min-h-[36px] cursor-pointer rounded-[7px] border text-[13.5px] font-semibold ${
                            quiz.continuityNeed === item.value
                              ? 'border-[#EA580C] bg-[#FF5A1F] text-white'
                              : 'border-[#E2E8F0] bg-white text-[#475569]'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="mb-1.5 text-[13.5px] font-semibold text-[#475569]">
                      Ngân sách / tập
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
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
                          className={`min-h-[36px] cursor-pointer rounded-[7px] border text-[13.5px] font-semibold ${
                            quiz.budgetTier === item.value
                              ? 'border-[#EA580C] bg-[#FF5A1F] text-white'
                              : 'border-[#E2E8F0] bg-white text-[#475569]'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap gap-3 text-[13.5px]">
                    <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                      <input
                        type="checkbox"
                        checked={quiz.hasExistingMasterVideo}
                        onChange={(e) =>
                          setQuiz((q) => ({ ...q, hasExistingMasterVideo: e.target.checked }))
                        }
                        className="h-4 w-4 accent-[#FF5A1F]"
                      />
                      Có sẵn Master
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                      <input
                        type="checkbox"
                        checked={quiz.commercialProductFocus}
                        onChange={(e) =>
                          setQuiz((q) => ({ ...q, commercialProductFocus: e.target.checked }))
                        }
                        className="h-4 w-4 accent-[#FF5A1F]"
                      />
                      Bán hàng / Ads
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-[#C2410C]">
                      <input
                        type="checkbox"
                        checked={quiz.targetMarketVietnam}
                        onChange={(e) =>
                          setQuiz((q) => ({ ...q, targetMarketVietnam: e.target.checked }))
                        }
                        className="h-4 w-4 accent-[#FF5A1F]"
                      />
                      Thị trường VN
                    </label>
                  </div>
                  <button
                    type="button"
                    disabled={recommending}
                    onClick={() => void handleRunAdvisor()}
                    className="btn-primary min-h-[38px] px-4 py-1.5 text-sm"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span>{recommending ? 'Đang chấm...' : 'Gợi ý tối ưu'}</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col justify-between rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/90 p-4 xl:col-span-5">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded bg-[#FF5A1F] px-2.5 py-0.5 font-mono text-[13px] font-bold text-white">
                      #1 GỢI Ý · {recommendation.topPick.caseId}
                    </span>
                    <span className="font-mono text-base font-bold text-[#047857]">
                      {recommendation.topPick.fitPercent}/100
                    </span>
                  </div>
                  <h3 className="mt-2 font-display text-lg font-bold text-[#0F172A]">
                    {recommendation.topPick.vietnameseTitle}
                  </h3>
                  <ul className="mt-2 space-y-1 text-[13.5px] text-[#475569]">
                    {recommendation.topPick.reasons.slice(0, 3).map((r, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#10B981]" />
                        <span>{r}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#FED7AA] pt-3">
                  <span className="font-mono text-[13.5px] font-semibold text-[#047857]">
                    {recommendation.topPick.nodeCount} node · {recommendation.topPick.costRangeUsdLabel}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const bp = blueprints.find((b) => b.id === recommendation.topPick.caseId);
                      if (bp) void handleInstantiate(bp, recommendation.suggestAttachUpstreamModule14);
                    }}
                    className="btn-primary min-h-[38px] px-3.5 py-1.5 text-sm"
                  >
                    <span>Khởi tạo {recommendation.topPick.caseId}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 rounded-[9px] border border-[#E2E8F0] bg-[#F1F5F9] p-1">
                  {(['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] as CaseId[]).map((cid) => (
                    <button
                      key={cid}
                      type="button"
                      onClick={() => setEconReq((r) => ({ ...r, caseId: cid }))}
                      className={`min-h-[34px] cursor-pointer rounded-[7px] px-3 font-mono text-sm font-bold ${
                        econReq.caseId === cid
                          ? 'bg-[#FF5A1F] text-white'
                          : 'text-[#475569] hover:bg-white'
                      }`}
                    >
                      {cid}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-4 text-sm">
                  <label className="flex items-center gap-2">
                    <span className="font-semibold text-[#475569]">Re-roll:</span>
                    <input
                      type="range"
                      min={1.5}
                      max={3.5}
                      step={0.1}
                      value={econReq.rerollFactor}
                      onChange={(e) =>
                        setEconReq((r) => ({ ...r, rerollFactor: Number(e.target.value) }))
                      }
                      className="range-orange w-24"
                    />
                    <span className="font-mono font-bold text-[#C2410C]">
                      {econReq.rerollFactor.toFixed(1)}x
                    </span>
                  </label>
                  <select
                    value={econReq.durationSec}
                    onChange={(e) =>
                      setEconReq((r) => ({ ...r, durationSec: Number(e.target.value) }))
                    }
                    className="input-control min-h-[36px] px-2.5 py-1 font-mono text-sm"
                  >
                    <option value={20}>20s</option>
                    <option value={45}>45s</option>
                    <option value={60}>60s</option>
                    <option value={120}>120s</option>
                    <option value={180}>180s</option>
                  </select>
                  <label className="flex items-center gap-2">
                    <span className="font-semibold text-[#475569]">Số tập:</span>
                    <input
                      type="range"
                      min={1}
                      max={12}
                      step={1}
                      value={econReq.episodeCount}
                      onChange={(e) =>
                        setEconReq((r) => ({ ...r, episodeCount: Number(e.target.value) }))
                      }
                      className="range-orange w-20"
                    />
                    <span className="font-mono font-bold">{econReq.episodeCount}</span>
                  </label>
                </div>
              </div>

              {econResult.c4Pass2Comparison && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5]/60 p-3.5 text-sm">
                    <div className="font-bold text-[#047857]">
                      Path 2A · Omni Upscale (~
                      {econResult.c4Pass2Comparison.pathAOmniStandaloneUpscale.pass2RerollMultiplier.toFixed(1)}
                      x)
                    </div>
                    <div className="mt-1 font-mono text-base font-bold">
                      ${econResult.c4Pass2Comparison.pathAOmniStandaloneUpscale.totalPerEpisode1080pUsd.toFixed(2)} (1080p) · $
                      {econResult.c4Pass2Comparison.pathAOmniStandaloneUpscale.totalPerEpisode4kUsd.toFixed(2)} (4K)
                    </div>
                  </div>
                  <div className="rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED]/70 p-3.5 text-sm">
                    <div className="font-bold text-[#C2410C]">
                      Path 2B · Cross-Model Veo (
                      {econResult.c4Pass2Comparison.pathBVertexVeoKeyframeRerender.pass2RerollMultiplier.toFixed(1)}
                      x re-roll)
                    </div>
                    <div className="mt-1 font-mono text-base font-bold">
                      ${econResult.c4Pass2Comparison.pathBVertexVeoKeyframeRerender.totalPerEpisode1080pUsd.toFixed(2)} (1080p) · $
                      {econResult.c4Pass2Comparison.pathBVertexVeoKeyframeRerender.totalPerEpisode4kUsd.toFixed(2)} (4K)
                    </div>
                  </div>
                </div>
              )}

              {econResult.c3MatrixSummary && (
                <div className="rounded-[9px] border border-[#A7F3D0] bg-[#ECFDF5]/80 px-4 py-2.5 text-sm font-semibold text-[#047857]">
                  Ma trận {econResult.c3MatrixSummary.totalVariants} biến thể chỉ render{' '}
                  {econResult.c3MatrixSummary.renderedSecondsMatrix}s thay vì{' '}
                  {econResult.c3MatrixSummary.renderedSecondsNaive}s (Tiết kiệm{' '}
                  {econResult.c3MatrixSummary.matrixSavingsPct}%)
                </div>
              )}

              <div className="overflow-x-auto rounded-[10px] border border-[#E2E8F0] bg-white">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                    <tr>
                      <th className="px-3.5 py-2.5 font-semibold">Đường sinh video</th>
                      <th className="px-3.5 py-2.5 text-right font-semibold">Mỗi tập</th>
                      <th className="px-3.5 py-2.5 text-right font-semibold">{econReq.episodeCount} tập</th>
                      <th className="px-3.5 py-2.5 text-right font-semibold">Tiết kiệm</th>
                      <th className="px-3.5 py-2.5 text-right font-semibold">VN</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {econResult.paths.map((p) => (
                      <tr
                        key={p.id}
                        className={p.id === econResult.recommendedPathId ? 'bg-[#FFF7ED]/75' : ''}
                      >
                        <td className="px-3.5 py-2.5">
                          <div className="font-semibold text-[#0F172A]">{p.label}</div>
                          <div className="text-[13px] text-[#64748B]">{p.notes}</div>
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono font-bold tabular-nums">
                          {p.flowCreditsPerEpisode > 0
                            ? `~${p.flowCreditsPerEpisode} cr`
                            : `$${p.perEpisodeUsd.toFixed(2)}`}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                          {p.flowCreditsPerEpisode > 0
                            ? `~${(p.flowCreditsPerEpisode * econReq.episodeCount).toLocaleString('en-US')} cr`
                            : `$${p.seriesTotalUsd.toFixed(2)}`}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono font-bold text-[#047857]">
                          -{p.savingsVsNaiveVeo4kPct.toFixed(0)}%
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          {p.vnCommercialClean ? (
                            <span className="inline-flex items-center gap-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[13px] font-semibold text-[#047857]">
                              <ShieldCheck className="h-3.5 w-3.5" /> Sạch
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 text-[13px] font-semibold text-[#C2410C]">
                              <AlertTriangle className="h-3.5 w-3.5" /> Khóa VN
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {econResult.vnWatermarkNotice && (
                <div className="flex items-start gap-2 rounded-[9px] border border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-2.5 text-[13.5px] text-[#C2410C]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{PRICING_2026.vnVisibleWatermarkWarning}</span>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Primary View: 6 Pure Expert Case Blueprint Cards */}
      <section className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
        {blueprints.map((bp) => {
          const isRecommended = recommendation.topPick.caseId === bp.id;
          const upstreamOn = Boolean(attachUpstreamMap[bp.id]);
          const effectiveNodes = bp.nodeCount + (upstreamOn ? 2 : 0);

          return (
            <article
              key={bp.id}
              className={
                isRecommended
                  ? 'border-beam flex flex-col p-5'
                  : 'glass-card glass-card-interactive flex flex-col p-5'
              }
            >
              <div className="relative z-[2] flex h-full flex-col">
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] border border-[#FED7AA] bg-[#FFF7ED] font-mono text-sm font-bold text-[#C2410C]">
                      {bp.id}
                    </span>
                    <div className="min-w-0">
                      <h3 className="font-display text-[1.0625rem] font-bold leading-snug text-[#0F172A]">
                        {bp.vietnameseTitle.replace(/^C\d:\s*/, '')}
                      </h3>
                      <div className="font-mono text-[13px] text-[#64748B]">{bp.slug}</div>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {isRecommended && (
                      <span className="rounded bg-[#FF5A1F] px-2 py-0.5 font-mono text-[13px] font-bold text-white">
                        Advisor #1
                      </span>
                    )}
                    {!bp.usesVideoGeneration && (
                      <span className="rounded border border-[#BAE6FD] bg-[#F0F9FF] px-2 py-0.5 font-mono text-[13px] font-semibold text-[#0369A1]">
                        Zero-Video-Gen
                      </span>
                    )}
                  </div>
                </div>

                <p className="mt-2.5 text-[14px] leading-relaxed text-[#475569]">{bp.tagline}</p>

                <div className="mt-3">
                  <div className="mb-1.5 flex items-center justify-between text-[13px] text-[#64748B]">
                    <span className="flex items-center gap-1 font-semibold">
                      <GitBranch className="h-3.5 w-3.5 text-[#EA580C]" /> DAG Topology
                    </span>
                    <span className="font-mono font-bold text-[#0F172A]">{effectiveNodes} node</span>
                  </div>
                  <MiniDagPreview blueprint={bp} />
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5 text-[13px]">
                  <span className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white/85 px-2 py-0.5 font-mono font-semibold text-[#0F172A]">
                    <Volume2 className="h-3.5 w-3.5 text-[#0EA5E9]" />
                    {AUDIO_LABELS[bp.defaultAudioMode] ?? bp.defaultAudioMode}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white/85 px-2 py-0.5 font-mono font-semibold text-[#0F172A]">
                    <Layers className="h-3.5 w-3.5 text-[#EA580C]" />
                    {bp.defaultAspectRatio}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-mono font-bold text-[#047857]">
                    <Zap className="h-3.5 w-3.5" />
                    {bp.costRangeUsdLabel}
                  </span>
                </div>

                <div className="mt-3 space-y-1.5 border-t border-[#E2E8F0] pt-3 text-[13.5px] text-[#475569]">
                  {bp.complianceGuardrails.slice(0, 2).map((rule, idx) => (
                    <div key={idx} className="flex items-start gap-1.5">
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#10B981]" />
                      <span>{rule}</span>
                    </div>
                  ))}
                </div>

                <div className="mt-auto pt-4">
                  {bp.supportsUpstreamRefModule && (
                    <label className="mb-2.5 flex cursor-pointer items-center justify-between gap-2 rounded-[9px] border border-[#FED7AA] bg-[#FFF7ED]/85 px-3 py-2 text-[13.5px]">
                      <span className="flex items-center gap-2 font-medium text-[#0F172A]">
                        <input
                          type="checkbox"
                          checked={upstreamOn}
                          onChange={(e) =>
                            setAttachUpstreamMap((m) => ({ ...m, [bp.id]: e.target.checked }))
                          }
                          className="h-4 w-4 shrink-0 accent-[#FF5A1F]"
                        />
                        <span>Gắn Module #14 (+Gate 1)</span>
                      </span>
                      <span className="font-mono text-[13px] font-bold text-[#C2410C]">+2 node</span>
                    </label>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={instantiatingId === bp.id}
                      onClick={() => void handleInstantiate(bp)}
                      className="btn-primary min-h-[40px] flex-1 shrink-0 whitespace-nowrap px-3.5 py-2 text-sm"
                    >
                      <Play className="h-4 w-4 shrink-0 fill-current" />
                      <span>{instantiatingId === bp.id ? 'Đang tạo...' : 'Khởi tạo Flow'}</span>
                    </button>
                    {(['C1', 'C2', 'C3', 'C6'] as CaseId[]).includes(bp.id) && (
                      <button
                        type="button"
                        onClick={() => navigateTo('/autopilot', { caseId: bp.id })}
                        className="btn-secondary min-h-[40px] shrink-0 border-[#FED7AA] bg-[#FFF7ED] px-3 py-2 text-[13.5px] text-[#C2410C]"
                      >
                        <Sparkles className="h-4 w-4 text-[#EA580C]" />
                        <span>AI Tạo Phim</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setEconReq((r) => ({ ...r, caseId: bp.id }));
                        setToolsTab('economics');
                        setToolsOpen(true);
                      }}
                      title="Tính chi phí Case này"
                      className="btn-secondary min-h-[40px] shrink-0 px-2.5 py-2"
                    >
                      <Calculator className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
}
