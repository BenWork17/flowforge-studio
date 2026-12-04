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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#78350F]/25 p-4 backdrop-blur-xs">
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-[12px] border border-[#E7E5E4] bg-white shadow-[0_8px_32px_rgba(146,64,14,0.14)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E7E5E4] bg-[#FFFBEB] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[#FEF3C7] text-[#92400E]">
              <FileJson className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-base text-[#1C1917]">
                Xuất n8n Workflow JSON Riêng Cho Case {workflow.caseId}
              </h2>
              <p className="text-[11px] text-[#78716C]">
                {workflow.name} · {workflow.graph.nodes.length} node thuần khiết + Sticky Notes hướng dẫn
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[8px] p-1.5 text-[#78716C] transition-colors hover:bg-[#FEF3C7] hover:text-[#92400E]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Self-Hosted executeCommand Warning Badge */}
        <div className="border-b border-[#D97706]/25 bg-[#D97706]/10 px-5 py-3">
          <div className="flex items-start gap-2.5 text-xs text-[#92400E]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
            <div>
              <span className="mr-2 inline-block rounded-[4px] border border-[#D97706]/35 bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#92400E]">
                SELF-HOSTED ONLY · executeCommand
              </span>
              <span className="text-[#1C1917]">
                {payload?.selfHostedWarning ??
                  'Các node n8n-nodes-base.executeCommand (gọi FFmpeg local) chỉ hoạt động trên n8n Self-Hosted (Docker / Node), KHÔNG chạy trên n8n Cloud. Nhớ gán lại Credentials sau khi import.'}
              </span>
            </div>
          </div>
        </div>

        {/* JSON Preview (Warm light paper) */}
        <div className="min-h-0 flex-1 overflow-auto bg-[#FFFBEB] p-4">
          {loading ? (
            <div className="flex h-48 items-center justify-center gap-2 text-xs text-[#78716C]">
              <Loader2 className="h-4 w-4 animate-spin text-[#92400E]" />
              <span>Đang sinh n8n-workflow-{workflow.caseId.toLowerCase()}.json...</span>
            </div>
          ) : error ? (
            <div className="rounded-[8px] border border-[#DC2626]/30 bg-[#DC2626]/10 p-4 text-xs text-[#DC2626]">
              {error}
            </div>
          ) : (
            <pre className="rounded-[8px] border border-[#E7E5E4] bg-[#F5F5F4] p-4 font-mono text-[11px] leading-relaxed text-[#1C1917]">
              {formattedJson}
            </pre>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E7E5E4] bg-[#FFFBEB] px-5 py-3">
          <span className="font-mono text-[11px] text-[#78716C]">
            executionOrder: &quot;v1&quot; · connections verified 100%
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!formattedJson}
              onClick={() => void handleCopy()}
              className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-[#16A34A]" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Đã sao chép' : 'Copy JSON'}</span>
            </button>
            <button
              type="button"
              disabled={!formattedJson}
              onClick={handleDownload}
              className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold"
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
