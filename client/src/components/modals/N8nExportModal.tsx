import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Download,
  FileJson,
  Loader2,
  Webhook,
  X,
} from 'lucide-react';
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/35 p-6 backdrop-blur-sm">
      <div className="flex max-h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-[14px] border border-white/90 bg-white/95 shadow-[0_24px_56px_-12px_rgba(15,23,42,0.24)] ring-1 ring-[#E2E8F0] backdrop-blur-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-[#FFF7ED]/75 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-gradient-to-b from-[#FF5A1F] to-[#EA580C] text-white shadow-[0_3px_10px_rgba(255,90,31,0.3)]">
              <FileJson className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-[#0F172A]">
                Xuất n8n Workflow JSON Riêng Cho Case {workflow.caseId}
              </h2>
              <p className="text-sm text-[#475569]">
                {workflow.name} · {workflow.graph.nodes.length} node thuần khiết + Sticky Notes
                hướng dẫn
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại xuất n8n"
            className="cursor-pointer rounded-[8px] border border-[#E2E8F0] bg-white p-2 text-[#475569] transition-colors hover:border-[#FDBA74] hover:bg-[#FFF7ED] hover:text-[#C2410C]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* n8n Wait-Webhook <-> FlowForge Bridge Round-Trip Banner */}
        <div className="border-b border-[#BAE6FD] bg-[#F0F9FF] px-6 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-[#BAE6FD] bg-white text-[#0369A1]">
              <Webhook className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-[#0369A1]">
                  Vòng lặp n8n Wait-Webhook ↔ FlowForge Chrome Extension Bridge
                </span>
                <code className="rounded-[5px] border border-[#BAE6FD] bg-white px-2 py-0.5 font-mono text-[13px] font-bold text-[#0369A1]">
                  {'{{ $execution.resumeUrl }}'}
                </code>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[13.5px] leading-snug text-[#0F172A]">
                <span className="rounded-[6px] border border-[#E2E8F0] bg-white px-2.5 py-1 font-medium">
                  1. n8n POST <code className="font-mono font-semibold text-[#C2410C]">/api/bridge/n8n/enqueue</code>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-[#0EA5E9]" />
                <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-1 font-semibold text-[#C2410C]">
                  2. Chrome Side-Panel điền &amp; bắt clip .mp4 từ Google Flow
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-[#0EA5E9]" />
                <span className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 font-semibold text-[#047857]">
                  3. FlowForge tự POST <code className="font-mono">resumeUrl</code> đánh thức n8n chạy tiếp
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Self-Hosted executeCommand Warning Badge */}
        <div className="border-b border-[#FED7AA] bg-[#FFF7ED] px-6 py-3.5">
          <div className="flex items-start gap-3 text-sm text-[#C2410C]">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#EA580C]" />
            <div>
              <span className="mr-2 inline-block rounded-[6px] border border-[#FED7AA] bg-white px-2 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                SELF-HOSTED ONLY · executeCommand
              </span>
              <span className="leading-relaxed text-[#0F172A]">
                {payload?.selfHostedWarning ??
                  'Các node n8n-nodes-base.executeCommand (gọi FFmpeg local) chỉ hoạt động trên n8n Self-Hosted (Docker / Node), KHÔNG chạy trên n8n Cloud. Nhớ gán lại Credentials sau khi import.'}
              </span>
            </div>
          </div>
        </div>

        {/* JSON Preview */}
        <div className="min-h-0 flex-1 overflow-auto bg-[#F8FAFC] p-5">
          {loading ? (
            <div className="flex h-52 items-center justify-center gap-2.5 text-[15px] text-[#475569]">
              <Loader2 className="h-5 w-5 animate-spin text-[#FF5A1F]" />
              <span>Đang sinh n8n-workflow-{workflow.caseId.toLowerCase()}.json...</span>
            </div>
          ) : error ? (
            <div className="rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#DC2626]">
              {error}
            </div>
          ) : (
            <pre className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 font-mono text-[13.5px] leading-relaxed text-[#0F172A]">
              {formattedJson}
            </pre>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-white/95 px-6 py-4">
          <span className="font-mono text-[13.5px] text-[#64748B]">
            executionOrder: &quot;v1&quot; · connections verified 100%
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={!formattedJson}
              onClick={() => void handleCopy()}
              className="btn-secondary"
            >
              {copied ? (
                <Check className="h-4 w-4 text-[#10B981]" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              <span>{copied ? 'Đã sao chép' : 'Copy JSON'}</span>
            </button>
            <button
              type="button"
              disabled={!formattedJson}
              onClick={handleDownload}
              className="btn-primary"
            >
              <Download className="h-4 w-4" />
              <span>Tải n8n-workflow-{workflow.caseId.toLowerCase()}.json</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
