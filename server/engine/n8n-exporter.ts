import crypto from 'node:crypto';
import {
  CASE_BLUEPRINTS,
  type CaseId,
  type WorkflowGraph,
  type WorkflowNode,
  type WorkflowRecord,
} from '@shared/index';
import { validateDag } from './dag-validator';

export interface N8nNode {
  id: string;
  name: string;
  type: string;
  typeVersion: number;
  position: [number, number];
  parameters: Record<string, unknown>;
  notes?: string;
}

export interface N8nConnectionTarget {
  node: string;
  type: 'main';
  index: number;
}

export interface N8nWorkflowExport {
  id: string;
  name: string;
  active: boolean;
  nodes: N8nNode[];
  connections: Record<string, { main: N8nConnectionTarget[][] }>;
  settings: {
    executionOrder: 'v1';
    saveManualExecutions: boolean;
  };
  pinData: Record<string, unknown>;
  meta: {
    templateCredsSetupCompleted: boolean;
    flowforgeCaseId: CaseId;
    flowforgeCaseSlug: string;
    flowforgeWorkflowNodeCount: number;
    requiresSelfHostedForExecuteCommand: boolean;
    exportedAt: string;
  };
  tags: Array<{ name: string }>;
}

function mapNodeToN8nDefinition(
  node: WorkflowNode,
  caseId: CaseId,
): { type: string; typeVersion: number; parameters: Record<string, unknown> } {
  switch (node.type) {
    case 'channel_series_trigger':
      return {
        type: 'n8n-nodes-base.manualTrigger',
        typeVersion: 1,
        parameters: {},
      };

    case 'bible_state_loader':
      return {
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 4.2,
        parameters: {
          method: 'GET',
          url: 'http://127.0.0.1:3001/api/bibles',
          sendQuery: true,
          options: {},
        },
      };

    case 'story_script_agent':
      return {
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 4.2,
        parameters: {
          method: 'POST',
          url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
          authentication: 'genericCredentialType',
          genericAuthType: 'httpHeaderAuth',
          sendBody: true,
          specifyBody: 'json',
          jsonBody: JSON.stringify({
            flowforgeNode: node.type,
            mode: node.config.mode ?? 'serialized_drama_delta',
            caseId,
          }),
        },
      };

    case 'contact_sheet_keyframer':
      return {
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 4.2,
        parameters: {
          method: 'POST',
          url: 'https://generativelanguage.googleapis.com/v1beta/models/nano-banana-2.1:generateContent',
          authentication: 'genericCredentialType',
          genericAuthType: 'httpHeaderAuth',
          sendBody: true,
          specifyBody: 'json',
          jsonBody: JSON.stringify({
            mode: node.config.mode ?? 'contact_sheet_2x2',
            imageModel: node.config.imageModel ?? 'nano-banana-2.1',
          }),
        },
      };

    case 'shot_prompt_director':
      return {
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 4.2,
        parameters: {
          method: 'POST',
          url: 'http://127.0.0.1:3001/api/ai/prompt/validate-and-repair',
          sendBody: true,
          specifyBody: 'json',
          jsonBody: JSON.stringify({
            caseId,
            strictVeoValidator: true,
            autoRepairSafety: true,
          }),
        },
      };

    case 'audio_tts_bgm_engine':
      return {
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 4.2,
        parameters: {
          method: 'POST',
          url: 'https://generativelanguage.googleapis.com/v1beta/models/lyria-3.5:generateAudio',
          authentication: 'genericCredentialType',
          genericAuthType: 'httpHeaderAuth',
          sendBody: true,
          specifyBody: 'json',
          jsonBody: JSON.stringify({
            mode: node.config.mode ?? 'voiceover_first',
            ttsModel: node.config.ttsModel ?? 'gemini-3.8-tts',
            bgmModel: node.config.bgmModel ?? 'lyria-3.5',
            bpm: node.config.bpm ?? 120,
          }),
        },
      };

    case 'api_video_generator': {
      const modelId = String(node.config.modelId ?? 'gemini-omni-1.2-flash');
      const isVeo = modelId.startsWith('veo-3.1');
      return {
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 4.2,
        parameters: {
          method: 'POST',
          url: isVeo
            ? `https://us-central1-aiplatform.googleapis.com/v1/projects/{{$env.VERTEX_PROJECT_ID}}/locations/us-central1/publishers/google/models/${modelId}:predictLongRunning`
            : 'https://generativelanguage.googleapis.com/v1beta/interactions',
          authentication: 'genericCredentialType',
          genericAuthType: 'httpHeaderAuth',
          sendBody: true,
          specifyBody: 'json',
          jsonBody: JSON.stringify({
            model: modelId,
            mode: node.config.mode ?? 'omni_master_720p_1080p',
            resolution: node.config.resolution ?? '720p',
            retryMaxAttempts: Math.min(3, node.retryPolicy?.maxRetries ?? 2),
          }),
        },
      };
    }

    case 'flow_bridge_handoff':
      // CRITICAL: Omit `options.webhookSuffix` so `POST {{ $execution.resumeUrl }}` resumes cleanly without 404!
      return {
        type: 'n8n-nodes-base.wait',
        typeVersion: 1.1,
        parameters: {
          resume: 'webhook',
          httpMethod: 'POST',
          limitWaitTime: true,
          resumeAmount: 24,
          resumeUnit: 'hours',
          options: {},
        },
      };

    case 'continuity_critic_gate':
      return {
        type: 'n8n-nodes-base.if',
        typeVersion: 2.2,
        parameters: {
          conditions: {
            options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
            conditions: [
              {
                id: crypto.randomUUID(),
                leftValue: '={{ $json.branchTaken }}',
                rightValue: 'pass',
                operator: { type: 'string', operation: 'equals' },
              },
            ],
            combinator: 'and',
          },
          options: {},
        },
      };

    case 'human_approval_gate':
      // CRITICAL: Preserve C4 `c4_director_cut` & all human gates as Wait nodes (no webhookSuffix -> clean $execution.resumeUrl)
      return {
        type: 'n8n-nodes-base.wait',
        typeVersion: 1.1,
        parameters: {
          resume: 'webhook',
          httpMethod: 'POST',
          limitWaitTime: true,
          resumeAmount: 24,
          resumeUnit: 'hours',
          options: {},
        },
      };

    case 'postprod_ffmpeg_assembler':
      return {
        type: 'n8n-nodes-base.executeCommand',
        typeVersion: 1,
        parameters: {
          command: `ffmpeg -y -i input.mp4 -c:v libx264 -pix_fmt yuv420p -c:a aac MasterVideo_${caseId}.mp4`,
        },
      };

    case 'compliance_packaging_gate':
      return {
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 4.2,
        parameters: {
          method: 'POST',
          url: 'http://127.0.0.1:3001/api/ai/compliance/audit',
          sendBody: true,
          specifyBody: 'json',
          jsonBody: JSON.stringify({
            caseId,
            enforceYoutubePrivate: true,
            mode: node.config.mode ?? 'editorial_standard',
          }),
        },
      };

    case 'multi_channel_publisher':
      if (caseId === 'C3') {
        return {
          type: 'n8n-nodes-base.httpRequest',
          typeVersion: 4.2,
          parameters: {
            method: 'POST',
            url: 'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/',
            authentication: 'genericCredentialType',
            genericAuthType: 'httpHeaderAuth',
            sendBody: true,
            specifyBody: 'json',
            jsonBody: JSON.stringify({
              post_mode: 'MEDIA_UPLOAD',
              is_aigc: true,
              brand_content_toggle: true,
            }),
          },
        };
      }
      return {
        type: 'n8n-nodes-base.youTube',
        typeVersion: 1,
        parameters: {
          resource: 'video',
          operation: 'upload',
          title: '={{ $json.title }}',
          regionCode: 'VN',
          categoryId: '22',
          options: {
            privacyStatus: 'private',
            containsSyntheticMedia: true,
          },
        },
      };

    case 'reference_video_analyzer':
      return {
        type: 'n8n-nodes-base.executeCommand',
        typeVersion: 1,
        parameters: {
          command: `ffmpeg -i reference_input.mp4 -vf "select='gt(scene,${Number(node.config.sceneThreshold ?? 0.35)})',showinfo" -f null -`,
        },
      };

    case 'repurpose_localize_engine':
      return {
        type: 'n8n-nodes-base.executeCommand',
        typeVersion: 1,
        parameters: {
          command:
            node.config.mode === 'multilang_cultural_dub'
              ? 'ffmpeg -y -i MasterVideo.mp4 -i dub_en.wav -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -shortest Master_EN.mp4'
              : 'ffmpeg -y -i MasterVideo.mp4 -vf "crop=ih*9/16:ih:(iw-ih*9/16)/2:0,scale=720:1280" -c:v libx264 -c:a aac Short_9_16.mp4',
        },
      };
  }
}

/**
 * Exports a strictly Case-Specific `n8n-workflow.json` containing ONLY the
 * exact nodes of the provided workflow/case plus 2 guidance Sticky Notes.
 */
export function exportCaseWorkflowToN8n(
  workflow: Pick<WorkflowRecord, 'name' | 'caseId' | 'graph'>,
): N8nWorkflowExport {
  const dagCheck = validateDag(workflow.graph);
  if (!dagCheck.valid) {
    throw new Error(`Cannot export invalid/cyclic DAG to n8n: ${dagCheck.errors.join(' ')}`);
  }

  const bp = CASE_BLUEPRINTS[workflow.caseId];
  const usedNames = new Set<string>();
  const nodeIdToN8nName = new Map<string, string>();
  const n8nNodes: N8nNode[] = [];

  const nodeById = new Map(workflow.graph.nodes.map((n) => [n.id, n]));

  // Identify immediate predecessors of `flow_bridge_handoff` nodes so ONLY `httpRequest`-type
  // predecessors enqueue the n8n Wait-Webhook callback (`$execution.resumeUrl`), NEVER overwriting
  // `human_approval_gate` (preserving C4 `c4_director_cut` as `n8n-nodes-base.wait`)!
  const enqueueTargetByPredecessorId = new Map<string, WorkflowNode>();
  for (const edge of workflow.graph.edges) {
    const tgt = nodeById.get(edge.target);
    if (tgt && tgt.type === 'flow_bridge_handoff') {
      enqueueTargetByPredecessorId.set(edge.source, tgt);
    }
  }

  for (const node of workflow.graph.nodes) {
    let uniqueName = node.label.trim() || node.id;
    let suffix = 2;
    while (usedNames.has(uniqueName)) {
      uniqueName = `${node.label.trim()} (${suffix++})`;
    }
    usedNames.add(uniqueName);
    nodeIdToN8nName.set(node.id, uniqueName);

    const def = mapNodeToN8nDefinition(node, workflow.caseId);
    const downstreamFlowNode = enqueueTargetByPredecessorId.get(node.id);

    // Attach `/api/bridge/n8n/enqueue` ONLY to `httpRequest`-type immediate predecessors!
    if (
      downstreamFlowNode &&
      def.type === 'n8n-nodes-base.httpRequest' &&
      node.type !== 'human_approval_gate'
    ) {
      const flowMode = String(
        downstreamFlowNode.config.flowMode ?? downstreamFlowNode.config.mode ?? 'flow_ingredients',
      );
      def.parameters = {
        method: 'POST',
        url: 'http://127.0.0.1:3001/api/bridge/n8n/enqueue',
        sendBody: true,
        specifyBody: 'json',
        jsonBody: `={{ JSON.stringify({ caseId: "${workflow.caseId}", nodeId: "${downstreamFlowNode.id}", flowMode: "${flowMode}", n8nExecutionId: $execution.id, n8nResumeUrl: $execution.resumeUrl, shots: $json.shots || [] }) }}`,
        options: {
          n8nResumeUrlExpression: '={{ $execution.resumeUrl }}',
          n8nExecutionIdExpression: '={{ $execution.id }}',
        },
      };
    }

    n8nNodes.push({
      id: crypto.randomUUID(),
      name: uniqueName,
      type: def.type,
      typeVersion: def.typeVersion,
      position: [Math.round(node.position.x), Math.round(node.position.y)],
      parameters: def.parameters,
      notes: `FlowForge node "${node.id}" (${node.type}) — Case ${workflow.caseId}`,
    });
  }

  // Build exact n8n connections keyed 100% by `nodes[].name`
  const connections: Record<string, { main: N8nConnectionTarget[][] }> = {};

  for (const edge of workflow.graph.edges) {
    const srcNode = nodeById.get(edge.source);
    const srcName = nodeIdToN8nName.get(edge.source);
    const tgtName = nodeIdToN8nName.get(edge.target);
    if (!srcNode || !srcName || !tgtName) continue;

    if (!connections[srcName]) {
      connections[srcName] = {
        main: srcNode.type === 'continuity_critic_gate' ? [[], []] : [[]],
      };
    }

    const branchIdx =
      srcNode.type === 'continuity_critic_gate' && edge.sourceHandle === 'escalate' ? 1 : 0;

    while (connections[srcName]!.main.length <= branchIdx) {
      connections[srcName]!.main.push([]);
    }

    connections[srcName]!.main[branchIdx]!.push({
      node: tgtName,
      type: 'main',
      index: 0,
    });
  }

  const hasExecuteCommand = n8nNodes.some((n) => n.type === 'n8n-nodes-base.executeCommand');

  // Sticky Note 1: Credentials Separation & 2026 Compliance Guardrails
  n8nNodes.push({
    id: crypto.randomUUID(),
    name: 'Sticky Note — Credentials & 2026 Policy',
    type: 'n8n-nodes-base.stickyNote',
    typeVersion: 1,
    position: [0, -240],
    parameters: {
      width: 520,
      height: 210,
      color: 4,
      content: [
        `## FlowForge Studio · Case ${workflow.caseId} (${bp.slug}) — Google Flow-First + n8n Wait-Webhook`,
        '- **Google Flow Side-Panel Loop:** Node trước `flow_bridge_handoff` gọi `POST http://127.0.0.1:3001/api/bridge/n8n/enqueue` kèm `={{ $execution.resumeUrl }}`, rồi node `Wait` (không có `webhookSuffix`) tạm dừng chờ bạn tạo clip trên `flow.google` → Chrome Side-Panel Auto-Catch → Approve & Resume tự đánh thức n8n!',
        '- **Advanced API Fallback:** Tách riêng Track A (`GEMINI_API_KEY`) và Track B (`VERTEX_API_KEY` cho Vertex Veo 3.1 GA — bản preview AI Studio đã ngừng từ 22/10/2026).',
        '- **YouTube 2026 & VN Watermark:** Luôn giữ `privacyStatus: "private"` + `containsSyntheticMedia: true`; dùng Official API Fallback nếu cần bản thương mại sạch visible watermark tại VN.',
      ].join('\n'),
    },
  });

  // Sticky Note 2: Self-Hosted n8n Execute Command Advisory
  n8nNodes.push({
    id: crypto.randomUUID(),
    name: 'Sticky Note — n8n Self-Hosted FFmpeg Advisory',
    type: 'n8n-nodes-base.stickyNote',
    typeVersion: 1,
    position: [560, -240],
    parameters: {
      width: 500,
      height: 210,
      color: 3,
      content: [
        '## CẢNH BÁO: n8n Self-Hosted vs n8n Cloud',
        hasExecuteCommand
          ? '- Workflow này sử dụng node **`n8n-nodes-base.executeCommand`** chạy local **FFmpeg** (stitch, crop 9:16, scene-cut, matrix).'
          : '- Workflow có thể gọi FFmpeg local qua API FlowForge Studio.',
        '- **`executeCommand` CHỈ chạy trên n8n Self-Hosted** (Docker/Windows/Linux đã cài sẵn `ffmpeg` trong `PATH`), **KHÔNG khả dụng trên n8n Cloud**.',
        '- Nếu chạy trên n8n Cloud, hãy đổi các node `executeCommand` sang `HTTP Request` gọi về máy chủ FlowForge Studio local.',
      ].join('\n'),
    },
  });

  return {
    id: crypto.randomUUID(),
    name: `${workflow.name} [${workflow.caseId}: ${bp.slug}]`,
    active: false,
    nodes: n8nNodes,
    connections,
    settings: {
      executionOrder: 'v1',
      saveManualExecutions: true,
    },
    pinData: {},
    meta: {
      templateCredsSetupCompleted: false,
      flowforgeCaseId: workflow.caseId,
      flowforgeCaseSlug: bp.slug,
      flowforgeWorkflowNodeCount: workflow.graph.nodes.length,
      requiresSelfHostedForExecuteCommand: hasExecuteCommand,
      exportedAt: new Date().toISOString(),
    },
    tags: [
      { name: 'flowforge-studio' },
      { name: `case-${workflow.caseId.toLowerCase()}` },
      { name: bp.slug },
    ],
  };
}

export function exportBlueprintToN8n(caseId: CaseId, graphOverride?: WorkflowGraph): N8nWorkflowExport {
  const bp = CASE_BLUEPRINTS[caseId];
  return exportCaseWorkflowToN8n({
    name: bp.vietnameseTitle,
    caseId,
    graph: graphOverride ?? bp.defaultGraph,
  });
}
