import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Film,
  FolderOpen,
  LayoutGrid,
  Loader2,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  EXPLAINER_CATALOG_CATEGORIES,
  EXPLAINER_STYLE_PRESETS,
  EXPLAINER_TEMPLATE_CATALOG,
  computeExplainerDurationSec,
  getExplainerStylePreset,
  type ExplainerAspectRatio,
  type ExplainerCatalogCategory,
  type ExplainerFps,
  type ExplainerProject,
  type ExplainerReadcheckReport,
  type ExplainerScene,
  type ExplainerStarterTemplate,
  type ExplainerStylePresetId,
} from '@shared/index';
import { ExplainerExportModal } from '@/components/explainer/ExplainerExportModal';
import { ExplainerPreviewCanvas } from '@/components/explainer/ExplainerPreviewCanvas';
import { ExplainerSceneEditor } from '@/components/explainer/ExplainerSceneEditor';
import {
  createExplainerProject,
  deleteExplainerProject,
  generateExplainerProject,
  listExplainerProjects,
  updateExplainerProject,
} from '@/lib/explainer-api';
import { runExplainerReadcheck } from '@/lib/explainer-renderer';
import { navigateTo, useRoute } from '@/lib/router';
import { useStudioStore } from '@/lib/store';

function createLocalDraftProject(template?: ExplainerStarterTemplate): ExplainerProject {
  const tpl = template ?? EXPLAINER_TEMPLATE_CATALOG[0]!;
  const now = new Date().toISOString();
  const scenes: ExplainerScene[] = tpl.starterScenes.map((sc, idx) => ({
    ...sc,
    index: idx,
    data: structuredClone(sc.data),
  }));
  return {
    id: '',
    title: tpl.titleVi,
    topic: tpl.starterTopic,
    stylePresetId: tpl.stylePresetId,
    aspectRatio: tpl.defaultAspectRatio,
    fps: 60,
    resolutionTier: '1080p',
    scenes,
    voiceoverPath: null,
    voiceoverUrl: null,
    bgmPath: null,
    bgmUrl: null,
    bgmVolumeDb: -18,
    duckBgm: true,
    normalizeLoudness: true,
    burnSubtitles: false,
    subtitlePreset: tpl.defaultAspectRatio === '9:16' ? 'tiktok_bold' : 'cinema_16_9',
    outputVideoPath: null,
    outputVideoUrl: null,
    burnedVideoPath: null,
    burnedVideoUrl: null,
    srtPath: null,
    srtUrl: null,
    assPath: null,
    assUrl: null,
    metrics: null,
    totalDurationSec: computeExplainerDurationSec(scenes),
    createdAt: now,
    updatedAt: now,
  };
}

export function ExplainerPage(): React.ReactElement {
  const route = useRoute();
  const pushToast = useStudioStore((s) => s.pushToast);

  const deepLinkEpisodeId = route.params.get('episodeId') || '';
  const deepLinkShotId = route.params.get('shotId') || '';

  const [projects, setProjects] = useState<ExplainerProject[]>([]);
  const [project, setProject] = useState<ExplainerProject>(() => createLocalDraftProject());
  const [activeSceneIndex, setActiveSceneIndex] = useState<number>(0);
  const [dirty, setDirty] = useState<boolean>(false);

  const [loadingProjects, setLoadingProjects] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);

  // Quick Create Strip (collapsible once editing)
  const [quickCreateOpen, setQuickCreateOpen] = useState<boolean>(true);
  const [topicInput, setTopicInput] = useState<string>('');
  const [targetSceneCount, setTargetSceneCount] = useState<number>(5);
  const [generating, setGenerating] = useState<boolean>(false);

  // 24-Template Blueprint Catalog Modal
  const [catalogOpen, setCatalogOpen] = useState<boolean>(false);
  const [catalogCategory, setCatalogCategory] = useState<ExplainerCatalogCategory | 'ALL'>('ALL');
  const [catalogSearch, setCatalogSearch] = useState<string>('');

  // Readcheck Visual QA & Export Modal
  const [readcheckReport, setReadcheckReport] = useState<ExplainerReadcheckReport | null>(null);
  const [exportModalOpen, setExportModalOpen] = useState<boolean>(false);

  const projectRef = useRef(project);
  projectRef.current = project;

  // Initial load of saved Explainer projects
  useEffect(() => {
    let mounted = true;
    setLoadingProjects(true);
    listExplainerProjects()
      .then((list) => {
        if (!mounted) return;
        setProjects(list);
        if (list.length > 0) {
          setProject(list[0]!);
          setTopicInput(list[0]!.topic || '');
          setDirty(false);
          setQuickCreateOpen(false);
        }
      })
      .catch(() => {
        // Keep local starter draft cleanly if offline
      })
      .finally(() => {
        if (mounted) setLoadingProjects(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const activePreset = useMemo(
    () => getExplainerStylePreset(project.stylePresetId),
    [project.stylePresetId],
  );

  const filteredTemplates = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return EXPLAINER_TEMPLATE_CATALOG.filter((tpl) => {
      if (catalogCategory !== 'ALL' && tpl.category !== catalogCategory) return false;
      if (!q) return true;
      return (
        tpl.titleVi.toLowerCase().includes(q) ||
        tpl.titleEn.toLowerCase().includes(q) ||
        tpl.youtubeBenchmark.toLowerCase().includes(q) ||
        tpl.starterTopic.toLowerCase().includes(q) ||
        tpl.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [catalogCategory, catalogSearch]);

  const mutateProject = (updater: (prev: ExplainerProject) => ExplainerProject): void => {
    setProject((prev) => {
      const next = updater(prev);
      return {
        ...next,
        totalDurationSec: computeExplainerDurationSec(next.scenes),
      };
    });
    setDirty(true);
    setReadcheckReport(null);
  };

  // Persist current draft or update existing SQLite record
  const ensureSaved = async (): Promise<ExplainerProject> => {
    const current = projectRef.current;
    if (!current.id) {
      const created = await createExplainerProject({
        title: current.title.trim() || 'Explainer 60fps',
        topic: current.topic || current.title,
        stylePresetId: current.stylePresetId,
        aspectRatio: current.aspectRatio,
        fps: current.fps,
        resolutionTier: current.resolutionTier,
        scenes: current.scenes,
        bgmVolumeDb: current.bgmVolumeDb,
        duckBgm: current.duckBgm,
        normalizeLoudness: current.normalizeLoudness,
        burnSubtitles: current.burnSubtitles,
        subtitlePreset: current.subtitlePreset,
        voiceName: current.voiceName,
      });
      setProject(created);
      setProjects((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
      setDirty(false);
      return created;
    }

    if (!dirty) return current;

    const updated = await updateExplainerProject(current.id, {
      title: current.title.trim() || 'Explainer 60fps',
      topic: current.topic,
      stylePresetId: current.stylePresetId,
      aspectRatio: current.aspectRatio,
      fps: current.fps,
      resolutionTier: current.resolutionTier,
      scenes: current.scenes,
      bgmVolumeDb: current.bgmVolumeDb,
      duckBgm: current.duckBgm,
      normalizeLoudness: current.normalizeLoudness,
      burnSubtitles: current.burnSubtitles,
      subtitlePreset: current.subtitlePreset,
      voiceName: current.voiceName,
    });
    setProject(updated);
    setProjects((prev) => [updated, ...prev.filter((p) => p.id !== updated.id)]);
    setDirty(false);
    return updated;
  };

  const handleSave = async (): Promise<void> => {
    setSaving(true);
    try {
      const saved = await ensureSaved();
      pushToast({ tone: 'success', title: `Đã lưu dự án "${saved.title}"` });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Lưu dự án thất bại',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateBlankNew = async (): Promise<void> => {
    setSaving(true);
    try {
      const created = await createExplainerProject({
        title: `Explainer Mới (${activePreset.youtubeBenchmarks[0] ?? '60fps'})`,
        topic: topicInput.trim() || 'Giải thích cơ chế vận hành bằng đồ họa 60fps',
        stylePresetId: project.stylePresetId,
        aspectRatio: project.aspectRatio,
        fps: 60,
        resolutionTier: '1080p',
      });
      setProject(created);
      setProjects((prev) => [created, ...prev]);
      setActiveSceneIndex(0);
      setDirty(false);
      setReadcheckReport(null);
      setQuickCreateOpen(true);
      pushToast({ tone: 'success', title: `Đã tạo dự án mới "${created.title}"` });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Tạo dự án mới thất bại',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCurrent = async (): Promise<void> => {
    if (!project.id) return;
    setDeleting(true);
    try {
      await deleteExplainerProject(project.id);
      const remaining = projects.filter((p) => p.id !== project.id);
      setProjects(remaining);
      if (remaining.length > 0) {
        setProject(remaining[0]!);
        setTopicInput(remaining[0]!.topic || '');
      } else {
        setProject(createLocalDraftProject());
        setTopicInput('');
      }
      setActiveSceneIndex(0);
      setDirty(false);
      setConfirmDelete(false);
      setReadcheckReport(null);
      pushToast({ tone: 'info', title: 'Đã xóa dự án Explainer.' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Xóa dự án thất bại',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleSelectSavedProject = (projectId: string): void => {
    const found = projects.find((p) => p.id === projectId);
    if (!found) return;
    setProject(found);
    setTopicInput(found.topic || '');
    setActiveSceneIndex(0);
    setDirty(false);
    setConfirmDelete(false);
    setReadcheckReport(null);
  };

  const handleApplyStylePreset = (styleId: ExplainerStylePresetId): void => {
    const preset = getExplainerStylePreset(styleId);
    mutateProject((prev) => ({
      ...prev,
      stylePresetId: styleId,
      aspectRatio: styleId === 'shorts_kinetic' ? '9:16' : prev.aspectRatio,
      subtitlePreset:
        styleId === 'shorts_kinetic' ? 'tiktok_bold' : prev.subtitlePreset,
    }));
    pushToast({
      tone: 'info',
      title: `Đã đổi phong cách: ${preset.vietnameseName}`,
    });
  };

  const handleApplyBlueprint = async (tpl: ExplainerStarterTemplate): Promise<void> => {
    setCatalogOpen(false);
    setSaving(true);
    try {
      const created = await createExplainerProject({
        templateId: tpl.id,
        title: tpl.titleVi,
        topic: tpl.starterTopic,
        stylePresetId: tpl.stylePresetId,
        aspectRatio: tpl.defaultAspectRatio,
        fps: 60,
        resolutionTier: '1080p',
      });
      setProject(created);
      setProjects((prev) => [created, ...prev]);
      setTopicInput(created.topic);
      setActiveSceneIndex(0);
      setDirty(false);
      setQuickCreateOpen(false);
      setReadcheckReport(null);
      pushToast({
        tone: 'success',
        title: `Đã nạp mẫu "${tpl.titleVi}" (${created.scenes.length} cảnh 60fps)`,
      });
    } catch {
      // Fallback to local template draft if offline
      const draft = createLocalDraftProject(tpl);
      setProject(draft);
      setTopicInput(draft.topic);
      setActiveSceneIndex(0);
      setDirty(true);
      setQuickCreateOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateAiScenes = async (): Promise<void> => {
    const topic = topicInput.trim();
    if (topic.length < 2) {
      pushToast({
        tone: 'warning',
        title: 'Nhập chủ đề hoặc kịch bản ngắn trước khi lên cảnh AI.',
      });
      return;
    }

    setGenerating(true);
    try {
      const res = await generateExplainerProject({
        topic,
        stylePresetId: project.stylePresetId,
        aspectRatio: project.aspectRatio,
        targetSceneCount,
        language: 'vi-VN',
        createProject: true,
        fps: project.fps,
        resolutionTier: project.resolutionTier,
      });

      if (res.project) {
        setProject(res.project);
        setProjects((prev) => [res.project!, ...prev.filter((p) => p.id !== res.project!.id)]);
        setDirty(false);
      } else {
        mutateProject((prev) => ({
          ...prev,
          title: res.title,
          topic: res.topic,
          scenes: res.scenes,
        }));
      }
      setActiveSceneIndex(0);
      setQuickCreateOpen(false);
      setReadcheckReport(null);

      pushToast({
        tone: 'success',
        title:
          res.mode === 'live_gemini'
            ? `AI Gemini (${res.modelUsed ?? '3.8'}) đã dựng ${res.scenes.length} cảnh Explainer 60fps!`
            : `Smart Offline đã dựng ${res.scenes.length} cảnh Explainer 60fps ($0 phí API)!`,
        description: res.fallbackReason ?? undefined,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Lên cảnh Explainer thất bại',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleRunReadcheck = (): void => {
    const report = runExplainerReadcheck(project);
    setReadcheckReport(report);
    pushToast({
      tone: report.passed ? 'success' : 'warning',
      title: report.passed
        ? `Readcheck QA Đạt 100% (${report.checkedScenes} cảnh · Max IoU ${(report.maxIoU * 100).toFixed(0)}%)`
        : `Readcheck QA phát hiện ${report.issues.length} cảnh báo/lỗi bố cục`,
    });
  };

  const handleOpenExportModal = async (): Promise<void> => {
    try {
      await ensureSaved();
    } catch {
      // Let modal retry save when action runs
    }
    setExportModalOpen(true);
  };

  return (
    <div className="mx-auto flex w-full max-w-[1720px] flex-col gap-4 pb-6">
      {/* Hybrid Bridge Deep-Link Banner (when opened via /explainer?episodeId=...&shotId=...) */}
      {deepLinkEpisodeId && (
        <div className="border-beam flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2.5 text-[14.5px]">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] bg-[#FF5A1F] text-white">
              <Clapperboard className="h-4.5 w-4.5" />
            </span>
            <span className="font-bold text-[#0F172A]">
              Đang tạo cảnh Explainer 60fps gắn vào tập/shot từ Flow Bridge
            </span>
            <span className="chip-orange font-mono">
              Episode: {deepLinkEpisodeId}
              {deepLinkShotId ? ` · Shot: ${deepLinkShotId}` : ' · Tạo Shot mới'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigateTo('/bridge')}
              className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Về Flow Bridge</span>
            </button>
            <button
              type="button"
              onClick={() => void handleOpenExportModal()}
              className="btn-primary min-h-[36px] px-3.5 py-1 text-[13.5px]"
            >
              <Film className="h-4 w-4" />
              <span>Xuất &amp; Gắn ngay</span>
            </button>
          </div>
        </div>
      )}

      {/* PART 1: Compact Top Bar (Project Switcher + Primary Export CTA) */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <FolderOpen className="h-4.5 w-4.5 shrink-0 text-[#EA580C]" />
            <select
              value={project.id}
              disabled={loadingProjects || projects.length === 0}
              onChange={(e) => handleSelectSavedProject(e.target.value)}
              aria-label="Chọn dự án Explainer đã lưu"
              className="input-control min-h-[38px] max-w-[230px] bg-white text-[13.5px] font-semibold"
            >
              {projects.length === 0 ? (
                <option value="">Bản nháp mới (chưa lưu)</option>
              ) : (
                projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} ({p.aspectRatio})
                  </option>
                ))
              )}
            </select>
          </div>

          <input
            type="text"
            value={project.title}
            onChange={(e) => mutateProject((prev) => ({ ...prev, title: e.target.value }))}
            placeholder="Tên dự án Explainer 60fps..."
            className="input-control min-h-[38px] min-w-[200px] flex-1 bg-white text-[14.5px] font-bold"
          />

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleCreateBlankNew()}
              className="btn-secondary min-h-[38px] px-3 py-1.5 text-[13.5px]"
              title="Tạo dự án Explainer mới"
            >
              <Plus className="h-4 w-4 text-[#EA580C]" />
              <span>Mới</span>
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="btn-secondary min-h-[38px] px-3 py-1.5 text-[13.5px]"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#EA580C]" />
              ) : (
                <Save className="h-4 w-4 text-[#EA580C]" />
              )}
              <span>{dirty || !project.id ? 'Lưu*' : 'Đã lưu'}</span>
            </button>

            {project.id && !confirmDelete && (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                title="Xóa dự án hiện tại"
                className="btn-ghost min-h-[38px] border border-[#FECACA] px-2.5 text-[13.5px] text-[#DC2626] hover:bg-[#FEF2F2]"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}

            {project.id && confirmDelete && (
              <div className="flex items-center gap-1 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-2 py-1">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleDeleteCurrent()}
                  className="cursor-pointer rounded-[6px] bg-[#DC2626] px-2.5 py-1 text-[13px] font-bold text-white"
                >
                  {deleting ? 'Đang xóa...' : 'Xác nhận xóa'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="cursor-pointer px-1.5 text-[13px] font-semibold text-[#475569]"
                >
                  Hủy
                </button>
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleOpenExportModal()}
          className="btn-primary min-h-[42px] shrink-0 px-4 text-[14.5px]"
        >
          <Film className="h-4.5 w-4.5" />
          <span>Xuất MP4 60fps / Gắn vào Flow Bridge</span>
        </button>
      </div>

      {/* PART 2: Collapsible Quick Create Strip (6 Channel Styles + 24 Blueprints + AI Script Generator) */}
      <div className="glass-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <button
            type="button"
            onClick={() => setQuickCreateOpen((v) => !v)}
            className="flex cursor-pointer items-center gap-2.5 text-left"
          >
            <Sparkles className="h-4.5 w-4.5 text-[#EA580C]" />
            <span className="font-display text-[15.5px] font-bold text-[#0F172A]">
              Tạo Nhanh AI &amp; Phong Cách Kênh
            </span>
            <span className="chip-orange">{activePreset.vietnameseName}</span>
            <span className="text-[13.5px] text-[#64748B]">
              {quickCreateOpen ? '(Thu gọn khi chỉnh sửa)' : '(Mở để tạo kịch bản AI hoặc đổi phong cách)'}
            </span>
            {quickCreateOpen ? (
              <ChevronUp className="h-4.5 w-4.5 text-[#475569]" />
            ) : (
              <ChevronDown className="h-4.5 w-4.5 text-[#475569]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setCatalogOpen(true)}
            className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]"
          >
            <LayoutGrid className="h-4 w-4 text-[#EA580C]" />
            <span>Kho 24 Mẫu Blueprint ({EXPLAINER_CATALOG_CATEGORIES.length} chủ đề)</span>
          </button>
        </div>

        {quickCreateOpen && (
          <div className="space-y-3.5 border-t border-[#E2E8F0] bg-white/70 px-4 py-3.5">
            {/* 6 Curated Channel Style Cards */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              {EXPLAINER_STYLE_PRESETS.map((preset) => {
                const isSelected = project.stylePresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleApplyStylePreset(preset.id)}
                    className={`flex cursor-pointer flex-col justify-between gap-2 rounded-[11px] border p-3 text-left transition-all ${
                      isSelected
                        ? 'border-[#FF5A1F] bg-[#FFF7ED] shadow-sm ring-1 ring-[#FF5A1F]/40'
                        : 'border-[#E2E8F0] bg-white/90 hover:border-[#FDBA74] hover:bg-[#FFFBF7]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[14px] font-bold text-[#0F172A]">
                        {preset.youtubeBenchmarks[0]}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        <span
                          className="h-3.5 w-3.5 rounded-full border border-[#CBD5E1]"
                          style={{ backgroundColor: preset.palette.bg }}
                        />
                        <span
                          className="h-3.5 w-3.5 rounded-full"
                          style={{ backgroundColor: preset.palette.accent }}
                        />
                        <span
                          className="h-3.5 w-3.5 rounded-full"
                          style={{ backgroundColor: preset.palette.accent2 }}
                        />
                      </div>
                    </div>
                    <div className="line-clamp-2 text-[13px] leading-snug text-[#475569]">
                      {preset.vietnameseName}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Topic/Script -> AI Lên Cảnh Explainer 60fps */}
            <div className="flex flex-wrap items-center gap-2.5">
              <input
                type="text"
                value={topicInput}
                onChange={(e) => setTopicInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !generating) {
                    void handleGenerateAiScenes();
                  }
                }}
                placeholder="Nhập chủ đề hoặc tóm tắt kịch bản (VD: Cách Transformer hoạt động, Chuỗi cung ứng chip bán dẫn, Vì sao lãi kép bứt phá)..."
                className="input-control min-h-[42px] min-w-[260px] flex-1 bg-white text-[14.5px]"
              />

              <select
                value={targetSceneCount}
                onChange={(e) => setTargetSceneCount(Number(e.target.value))}
                aria-label="Số cảnh dự kiến"
                className="input-control min-h-[42px] bg-white text-[14px] font-semibold"
              >
                {[4, 5, 6, 7, 8].map((n) => (
                  <option key={n} value={n}>
                    {n} cảnh
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={generating}
                onClick={() => void handleGenerateAiScenes()}
                className="btn-primary min-h-[42px] px-4 text-[14.5px]"
              >
                {generating ? (
                  <Loader2 className="h-4.5 w-4.5 animate-spin" />
                ) : (
                  <Sparkles className="h-4.5 w-4.5" />
                )}
                <span>{generating ? 'Đang lên cảnh...' : 'AI Lên Cảnh Explainer 60fps'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* PART 3: Main Split Workbench (Left = Live 60fps Canvas, Right = Scene Editor) */}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-12">
        <div className="xl:col-span-7">
          <ExplainerPreviewCanvas
            project={project}
            activeSceneIndex={activeSceneIndex}
            onSelectSceneIndex={setActiveSceneIndex}
            onChangeAspectRatio={(ratio: ExplainerAspectRatio) =>
              mutateProject((prev) => ({
                ...prev,
                aspectRatio: ratio,
                subtitlePreset: ratio === '9:16' ? 'tiktok_bold' : 'cinema_16_9',
              }))
            }
            onChangeFps={(fps: ExplainerFps) => mutateProject((prev) => ({ ...prev, fps }))}
            readcheckReport={readcheckReport}
            onRunReadcheck={handleRunReadcheck}
          />
        </div>

        <div className="xl:col-span-5">
          <ExplainerSceneEditor
            scenes={project.scenes}
            activeIndex={activeSceneIndex}
            onSelectIndex={setActiveSceneIndex}
            onChangeScenes={(nextScenes: ExplainerScene[]) =>
              mutateProject((prev) => ({ ...prev, scenes: nextScenes }))
            }
          />
        </div>
      </div>

      {/* Subtle MIT License Attribution Footer */}
      <footer className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1 text-[13px] text-[#64748B]">
        <span>Inspired by doorlessai/explainer-video · MIT License</span>
        <span className="font-mono">
          100% cục bộ · HTML5 Canvas 60fps + Local FFmpeg H.264 · $0 phí API
        </span>
      </footer>

      {/* 24 Starter Blueprints Modal */}
      {catalogOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/55 p-3 backdrop-blur-sm sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label="Kho 24 Mẫu Blueprint Explainer 60fps"
        >
          <div className="glass-card flex max-h-[88vh] w-full max-w-[1080px] flex-col overflow-hidden bg-white/95 shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] bg-[#FFFBF7] px-5 py-3.5">
              <div>
                <h2 className="font-display text-[18px] font-bold text-[#0F172A]">
                  Kho 24 Mẫu Blueprint Explainer 60fps
                </h2>
                <p className="text-[13.5px] text-[#475569]">
                  8 nhóm nội dung phổ biến — 1 nhấp nạp đủ cảnh, số liệu mẫu và lời thoại tiếng Việt.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCatalogOpen(false)}
                className="btn-ghost min-h-[38px] border border-[#E2E8F0] px-3 text-[14px]"
              >
                <X className="h-4 w-4" />
                <span>Đóng</span>
              </button>
            </div>

            <div className="space-y-3 border-b border-[#E2E8F0] bg-white px-5 py-3">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="text"
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  placeholder="Tìm mẫu theo chủ đề, kênh (Vox, Kurzgesagt, ByteByteGo, 3Blue1Brown, Fern, Keynote)..."
                  className="input-control min-h-[40px] w-full pl-9 text-[14px]"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setCatalogCategory('ALL')}
                  className={catalogCategory === 'ALL' ? 'chip-active' : 'chip-filter'}
                >
                  Tất cả ({EXPLAINER_TEMPLATE_CATALOG.length})
                </button>
                {EXPLAINER_CATALOG_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCatalogCategory(cat)}
                    className={catalogCategory === cat ? 'chip-active' : 'chip-filter'}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid flex-1 grid-cols-1 gap-3 overflow-y-auto p-5 sm:grid-cols-2 lg:grid-cols-3">
              {filteredTemplates.map((tpl) => {
                const stylePreset = getExplainerStylePreset(tpl.stylePresetId);
                return (
                  <div
                    key={tpl.id}
                    className="flex flex-col justify-between gap-3 rounded-[12px] border border-[#E2E8F0] bg-white p-3.5 transition-all hover:border-[#FDBA74] hover:shadow-md"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="chip-orange">{tpl.category}</span>
                        <span className="font-mono text-[13px] font-bold text-[#475569]">
                          {tpl.defaultAspectRatio} · {tpl.starterScenes.length} cảnh
                        </span>
                      </div>
                      <h3 className="font-display text-[15.5px] font-bold leading-snug text-[#0F172A]">
                        {tpl.titleVi}
                      </h3>
                      <p className="line-clamp-2 text-[13.5px] text-[#475569]">
                        {tpl.starterTopic}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-[#F1F5F9] pt-2.5">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="h-3.5 w-3.5 rounded-full border border-[#CBD5E1]"
                          style={{ backgroundColor: stylePreset.palette.bg }}
                        />
                        <span
                          className="h-3.5 w-3.5 rounded-full"
                          style={{ backgroundColor: stylePreset.palette.accent }}
                        />
                        <span className="max-w-[125px] truncate text-[13px] font-semibold text-[#64748B]">
                          {tpl.youtubeBenchmark}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleApplyBlueprint(tpl)}
                        className="btn-primary min-h-[36px] px-3 py-1 text-[13.5px]"
                      >
                        Dùng mẫu
                      </button>
                    </div>
                  </div>
                );
              })}

              {filteredTemplates.length === 0 && (
                <div className="col-span-full py-10 text-center text-[15px] text-[#64748B]">
                  Không tìm thấy mẫu phù hợp với từ khóa &ldquo;{catalogSearch}&rdquo;.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Export MP4 60fps & Hybrid Flow Bridge Modal */}
      <ExplainerExportModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        project={project}
        onProjectUpdated={(updated) => {
          setProject(updated);
          setProjects((prev) => [updated, ...prev.filter((p) => p.id !== updated.id)]);
          setDirty(false);
        }}
        onEnsureSaved={ensureSaved}
        initialEpisodeId={deepLinkEpisodeId || undefined}
        initialShotId={deepLinkShotId || undefined}
      />
    </div>
  );
}

export default ExplainerPage;
