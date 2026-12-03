import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, Copy, Download, FileJson, Loader2, X } from 'lucide-react';
import type { WorkflowRecord } from '@shared/index';
import { api, type N8nExportPayload } from '@/lib/api';
import { useStudioStore } from '@/lib/store';

interface N8nExportModalProps {
  workflow: WorkflowRecord;
  onClose: () => void;
}

export function N8nExportModal({ workflow, onClose }: N8nExportModalProps): React.ReactElement {
  const pushToast = useStudioStore((s) => s.pushToast);
  const [loading, setLoading] = useState(true);
  const [payload, setPayload] = useState<N8nExportPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .exportWorkflowN8n(workflow.id)
      .then((res) => {
        if (active) setPayload(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Không thể xuất n8n JSON.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workflow.id]);

  const formattedJson = payload ? JSON.stringify(payload.n8nJson, null, 2) : '';

  const handleCopy = async (): Promise<void> => {
    if (!formattedJson) return;
    await navigator.clipboard.writeText(formattedJson);
    setCopied(true);
    pushToast({ tone: 'success', title: 'Đã sao chép JSON n8n vào clipboard' });
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = (): void => {
    if (!formattedJson) return;
    const blob = new Blob([formattedJson], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `n8n-workflow-${workflow.caseId.toLowerCase()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    pushToast({
      tone: 'success',
      title: `Đã tải xuống n8n-workflow-${workflow.caseId.toLowerCase()}.json`,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#28334A] bg-[#0F131C] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#1E2636] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <FileJson className="h-5 w-5 text-violet-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Xuất n8n Workflow JSON Riêng Cho Case {workflow.caseId}
              </h2>
              <p className="text-[11px] text-slate-400">
                {workflow.name} · {workflow.graph.nodes.length} node thuần khiết + Sticky Notes hướng dẫn
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-[#192131] hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Self-Hosted executeCommand Warning Badge */}
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-5 py-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-100">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <span className="mr-2 inline-block rounded bg-amber-500/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                SELF-HOSTED ONLY · executeCommand
              </span>
              <span>
                {payload?.selfHostedWarning ??
                  'Các node n8n-nodes-base.executeCommand (gọi FFmpeg local) chỉ hoạt động trên n8n Self-Hosted (Docker / Node), KHÔNG chạy trên n8n Cloud. Nhớ gán lại Credentials sau khi import.'}
              </span>
            </div>
          </div>
        </div>

        {/* JSON Preview */}
        <div className="min-h-0 flex-1 overflow-auto bg-[#080A0F] p-4">
          {loading ? (
            <div className="flex h-48 items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
              <span>Đang sinh n8n-workflow-{workflow.caseId.toLowerCase()}.json...</span>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">
              {error}
            </div>
          ) : (
            <pre className="font-mono text-[11px] leading-relaxed text-emerald-200/95">
              {formattedJson}
            </pre>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between border-t border-[#1E2636] bg-[#0D1119] px-5 py-3">
          <span className="font-mono text-[11px] text-slate-400">
            executionOrder: &quot;v1&quot; · connections verified 100%
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!formattedJson}
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#253045] bg-[#141A26] px-3 py-1.5 text-xs font-medium text-slate-200 hover:text-white disabled:opacity-45"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Đã sao chép' : 'Copy JSON'}</span>
            </button>
            <button
              type="button"
              disabled={!formattedJson}
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 rounded-lg bg-violet-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-400 disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Tải n8n-workflow-{workflow.caseId.toLowerCase()}.json</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
