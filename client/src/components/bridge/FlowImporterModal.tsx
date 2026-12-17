import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  FolderInput,
  FolderOpen,
  FolderSearch,
  Upload,
  X,
} from 'lucide-react';
import type { FlowImportResponse } from '@shared/index';
import { api } from '@/lib/api';
import { useStudioStore } from '@/lib/store';

const MAX_TAKEOUT_ZIP_BYTES = 250 * 1024 * 1024;
const FOLDER_PICKER_ATTRS = {
  webkitdirectory: '',
  directory: '',
} as React.InputHTMLAttributes<HTMLInputElement>;

type ImporterTab = 'takeout_zip' | 'folder_upload' | 'local_folder';

export interface FlowImporterModalProps {
  open: boolean;
  onClose: () => void;
  allowedDownloadsDir: string;
  watchFolderPath?: string;
  onImported: () => Promise<void>;
}

export function FlowImporterModal({
  open,
  onClose,
  allowedDownloadsDir,
  watchFolderPath,
  onImported,
}: FlowImporterModalProps): React.ReactElement | null {
  const channels = useStudioStore((s) => s.channels);
  const refreshChannels = useStudioStore((s) => s.refreshChannels);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [importerTab, setImporterTab] = useState<ImporterTab>('takeout_zip');
  const [importSeriesId, setImportSeriesId] = useState('');
  const [importEpisodeId, setImportEpisodeId] = useState('');
  const [importNewEpisodeTitle, setImportNewEpisodeTitle] = useState('');
  const [selectedClipFiles, setSelectedClipFiles] = useState<File[]>([]);
  const [localFolderPath, setLocalFolderPath] = useState(watchFolderPath || 'data/flow-inbox');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<FlowImportResponse | null>(null);
  const [zipDragOver, setZipDragOver] = useState(false);

  const allSeries = useMemo(
    () => channels.flatMap((c) => c.series.map((s) => ({ ...s, channelName: c.name }))),
    [channels],
  );
  const selectedImportSeries = useMemo(
    () => allSeries.find((s) => s.id === importSeriesId) ?? allSeries[0] ?? null,
    [allSeries, importSeriesId],
  );

  useEffect(() => {
    if (!importSeriesId && allSeries[0]?.id) setImportSeriesId(allSeries[0].id);
  }, [allSeries, importSeriesId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const buildImportTargetOpts = () => ({
    seriesId: selectedImportSeries?.id || undefined,
    episodeId: importEpisodeId || undefined,
    createNewEpisodeTitle:
      !importEpisodeId && importNewEpisodeTitle.trim() ? importNewEpisodeTitle.trim() : undefined,
  });

  const handleImportTakeoutZipFile = async (file: File): Promise<void> => {
    if (!file.name.toLowerCase().endsWith('.zip')) {
      pushToast({ tone: 'warning', title: 'Chỉ hỗ trợ tệp nén .zip Google Takeout' });
      return;
    }
    if (file.size > MAX_TAKEOUT_ZIP_BYTES) {
      pushToast({
        tone: 'warning',
        title: 'Tệp Takeout ZIP vượt quá giới hạn 250 MB',
        description: 'Giải nén trên máy rồi dùng tab "Thư mục clip máy" hoặc "Quét thư mục".',
      });
      return;
    }
    setImporting(true);
    try {
      const res = await api.importTakeoutZip(file, buildImportTargetOpts());
      setImportResult(res);
      await Promise.all([refreshChannels(), onImported()]);
      pushToast({
        tone: 'success',
        title: `Đã nhập ${res.totalClipsImported} clip từ Google Takeout ZIP`,
        description: `Tập: ${res.episodeTitle} · ${res.importedBibleAssetsCount} ảnh Bible.`,
      });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Nhập Takeout ZIP thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setImporting(false);
    }
  };

  const handleImportSelectedClips = async (): Promise<void> => {
    if (selectedClipFiles.length === 0) return;
    setImporting(true);
    try {
      const res = await api.importUploadedClips(selectedClipFiles, buildImportTargetOpts());
      setImportResult(res);
      setSelectedClipFiles([]);
      await Promise.all([refreshChannels(), onImported()]);
      pushToast({
        tone: 'success',
        title: `Đã nhập ${res.totalClipsImported} clip vào "${res.episodeTitle}"`,
      });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Nhập thư mục clip thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setImporting(false);
    }
  };

  const handleImportLocalFolder = async (): Promise<void> => {
    const trimmed = localFolderPath.trim();
    if (!trimmed) return;
    setImporting(true);
    try {
      const res = await api.importLocalFolder({ folderPath: trimmed, ...buildImportTargetOpts() });
      setImportResult(res);
      await Promise.all([refreshChannels(), onImported()]);
      pushToast({
        tone: 'success',
        title: `Đã quét & nhập ${res.totalClipsImported} clip từ thư mục cục bộ`,
      });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Quét thư mục cục bộ thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Nhập dự án từ Google Flow / ZIP"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="glass-card max-h-[90vh] w-full max-w-4xl overflow-y-auto bg-white/97 p-6 shadow-2xl space-y-5"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
              <FolderInput className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-[#0F172A]">
                Nhập Dự Án / Clip từ Google Flow
              </h2>
              <p className="text-sm text-[#475569]">
                Hỗ trợ Google Takeout .zip, tải thư mục clip hoặc quét trực tiếp thư mục cấp phép.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ nhập"
            className="cursor-pointer rounded-[8px] p-1.5 text-[#64748B] hover:bg-[#FFF7ED] hover:text-[#C2410C]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 rounded-[10px] border border-[#E2E8F0] bg-[#F1F5F9]/90 p-1">
          {(
            [
              { id: 'takeout_zip' as ImporterTab, label: '1. Takeout .zip', icon: Archive },
              { id: 'folder_upload' as ImporterTab, label: '2. Thư mục clip máy', icon: FolderOpen },
              { id: 'local_folder' as ImporterTab, label: '3. Quét thư mục cục bộ', icon: FolderSearch },
            ] as const
          ).map((t) => {
            const TabIcon = t.icon;
            const active = importerTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setImporterTab(t.id)}
                className={`inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-[8px] px-3.5 py-1.5 text-sm font-semibold transition-all ${
                  active ? 'bg-[#FF5A1F] text-white shadow-xs' : 'text-[#475569] hover:bg-white'
                }`}
              >
                <TabIcon className="h-4 w-4 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-3 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-4 lg:col-span-4">
            <div className="text-sm font-bold text-[#0F172A]">Đích nhập vào thư viện</div>
            <div>
              <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">Series</label>
              <select
                value={selectedImportSeries?.id ?? ''}
                onChange={(e) => {
                  setImportSeriesId(e.target.value);
                  setImportEpisodeId('');
                }}
                className="input-control w-full bg-white text-sm"
              >
                {allSeries.length === 0 ? (
                  <option value="">Tự chọn Series mặc định</option>
                ) : (
                  allSeries.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.channelName} · {s.title}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">Tập đích</label>
              <select
                value={importEpisodeId}
                onChange={(e) => setImportEpisodeId(e.target.value)}
                className="input-control w-full bg-white text-sm"
              >
                <option value="">+ Tạo Tập mới tự động</option>
                {(selectedImportSeries?.episodes ?? []).map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    Tập {ep.episodeNumber}: {ep.title}
                  </option>
                ))}
              </select>
            </div>
            {!importEpisodeId && (
              <input
                type="text"
                value={importNewEpisodeTitle}
                onChange={(e) => setImportNewEpisodeTitle(e.target.value)}
                placeholder="Tên tập mới (tùy chọn)..."
                className="input-control w-full bg-white text-sm"
              />
            )}
          </div>

          <div className="lg:col-span-8">
            {importerTab === 'takeout_zip' && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setZipDragOver(true);
                }}
                onDragLeave={() => setZipDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setZipDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) void handleImportTakeoutZipFile(f);
                }}
                className={`flex h-full flex-col justify-between gap-4 rounded-[12px] border-2 border-dashed p-5 ${
                  zipDragOver ? 'border-[#FF5A1F] bg-[#FFF7ED]' : 'border-[#CBD5E1] bg-white'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-bold">Tải gói Google Takeout (.zip)</span>
                    <span className="rounded border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                      ≤ 250 MB
                    </span>
                  </div>
                  <p className="text-sm text-[#475569]">
                    Tự giải nén <code className="font-mono font-semibold">Takeout/Google Flow/</code>, đọc metadata &amp; trích last_frame bằng FFmpeg.
                  </p>
                </div>
                <div className="flex justify-end">
                  <label className="btn-primary min-h-[42px] cursor-pointer px-4 py-2 text-sm">
                    <Upload className="h-4 w-4" />
                    <span>{importing ? 'Đang xử lý...' : 'Chọn tệp .zip'}</span>
                    <input
                      type="file"
                      accept=".zip,application/zip"
                      disabled={importing}
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleImportTakeoutZipFile(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>
            )}

            {importerTab === 'folder_upload' && (
              <div className="flex h-full flex-col justify-between gap-4 rounded-[12px] border border-[#E2E8F0] bg-white p-5">
                <div className="space-y-3">
                  <div className="text-[15px] font-bold">Chọn thư mục hoặc nhiều tệp clip</div>
                  <div className="flex flex-wrap gap-2">
                    <label className="btn-secondary min-h-[40px] cursor-pointer px-3.5 py-1.5 text-sm">
                      <FolderOpen className="h-4 w-4 text-[#EA580C]" />
                      <span>Chọn Thư mục</span>
                      <input
                        type="file"
                        multiple
                        {...FOLDER_PICKER_ATTRS}
                        disabled={importing}
                        className="hidden"
                        onChange={(e) => {
                          const list = Array.from(e.target.files ?? []);
                          if (list.length > 0) setSelectedClipFiles(list);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <label className="btn-secondary min-h-[40px] cursor-pointer px-3.5 py-1.5 text-sm">
                      <Upload className="h-4 w-4 text-[#0EA5E9]" />
                      <span>Chọn nhiều file .mp4 / .json</span>
                      <input
                        type="file"
                        multiple
                        accept="video/mp4,video/webm,video/quicktime,image/*,.json"
                        disabled={importing}
                        className="hidden"
                        onChange={(e) => {
                          const list = Array.from(e.target.files ?? []);
                          if (list.length > 0) setSelectedClipFiles(list);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                  {selectedClipFiles.length > 0 && (
                    <div className="flex items-center justify-between rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-[13.5px] font-bold text-[#047857]">
                      <span>Đã chọn {selectedClipFiles.length} tệp</span>
                      <button type="button" onClick={() => setSelectedClipFiles([])} className="cursor-pointer text-[#DC2626] hover:underline">
                        Xóa
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex justify-end border-t border-[#E2E8F0] pt-3">
                  <button
                    type="button"
                    disabled={importing || selectedClipFiles.length === 0}
                    onClick={() => void handleImportSelectedClips()}
                    className="btn-primary min-h-[40px] px-4 py-2 text-sm"
                  >
                    <FolderInput className="h-4 w-4" />
                    <span>{importing ? 'Đang nhập...' : `Nhập ${selectedClipFiles.length} tệp`}</span>
                  </button>
                </div>
              </div>
            )}

            {importerTab === 'local_folder' && (
              <div className="flex h-full flex-col justify-between gap-4 rounded-[12px] border border-[#E2E8F0] bg-white p-5">
                <div className="space-y-3">
                  <div className="text-[15px] font-bold">Quét thư mục cục bộ (Zero-Upload)</div>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: 'data/flow-inbox', value: watchFolderPath || 'data/flow-inbox' },
                      { label: 'data/imports', value: 'data/imports' },
                      { label: 'Downloads', value: allowedDownloadsDir },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setLocalFolderPath(preset.value)}
                        className={`cursor-pointer rounded-[7px] border px-2.5 py-1 font-mono text-[13px] font-semibold ${
                          localFolderPath === preset.value
                            ? 'border-[#FF5A1F] bg-[#FFF7ED] text-[#C2410C]'
                            : 'border-[#E2E8F0] bg-white text-[#475569]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={localFolderPath}
                    onChange={(e) => setLocalFolderPath(e.target.value)}
                    placeholder="data/flow-inbox hoặc C:\\Users\\...\\Downloads"
                    className="input-control w-full font-mono text-sm"
                  />
                </div>
                <div className="flex justify-end border-t border-[#E2E8F0] pt-3">
                  <button
                    type="button"
                    disabled={importing || !localFolderPath.trim()}
                    onClick={() => void handleImportLocalFolder()}
                    className="btn-primary min-h-[40px] px-4 py-2 text-sm"
                  >
                    <FolderSearch className="h-4 w-4" />
                    <span>{importing ? 'Đang quét...' : 'Quét & Nhập bằng FFmpeg'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {importResult && (
          <div className="flex items-center justify-between gap-3 rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-sm font-bold text-[#047857]">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5" />
              Đã nhập {importResult.totalClipsImported} clip vào &ldquo;{importResult.episodeTitle}&rdquo;
            </span>
            <button type="button" onClick={onClose} className="btn-secondary min-h-[34px] px-3 py-1 text-[13px]">
              Xong
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
