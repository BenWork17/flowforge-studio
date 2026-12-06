import { describe, expect, it } from 'vitest';
import {
  CASE_BLUEPRINTS,
  CASE_BLUEPRINT_LIST,
  NO_GO_CLICKBAIT_TRAPS,
  attachUpstreamReferenceModule,
  recommendCase,
  type CaseId,
} from '@shared/index';
import { validateDag } from '../server/engine/dag-validator';
import { exportBlueprintToN8n } from '../server/engine/n8n-exporter';

const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('6 Pure Expert Case Blueprints (C1–C6) & Case-Specific n8n Exports', () => {
  it('validates all 6 Pure Case Blueprints pass Kahn acyclic validator with distinct topologies', () => {
    expect(CASE_BLUEPRINT_LIST).toHaveLength(6);
    expect(NO_GO_CLICKBAIT_TRAPS).toHaveLength(3);

    const topologySignatures = new Set<string>();

    for (const bp of CASE_BLUEPRINT_LIST) {
      expect(bp.defaultGraph.nodes.length).toBeGreaterThanOrEqual(6);
      expect(bp.defaultGraph.nodes.length).toBeLessThanOrEqual(11);
      expect(bp.nodeCount).toBe(bp.defaultGraph.nodes.length);

      const dag = validateDag(bp.defaultGraph);
      expect(dag.valid, `Case ${bp.id} failed Kahn validation: ${dag.errors.join(', ')}`).toBe(true);
      expect(dag.cycleNodeIds).toEqual([]);

      // Build topology signature from node types + normalized edge pairs
      const typeById = new Map(bp.defaultGraph.nodes.map((n) => [n.id, n.type]));
      const sig = [
        bp.defaultGraph.nodes.map((n) => n.type).join('->'),
        bp.defaultGraph.edges
          .map((e) => `${typeById.get(e.source)}:${e.sourceHandle ?? ''}>${typeById.get(e.target)}`)
          .sort()
          .join('|'),
      ].join('::');

      expect(topologySignatures.has(sig), `Duplicate topology detected on ${bp.id}`).toBe(false);
      topologySignatures.add(sig);
    }

    // Specific Case Purity assertions:
    // C1: Audio-First (TTS+BGM runs BEFORE Shot Director)
    const c1Order = validateDag(CASE_BLUEPRINTS.C1.defaultGraph).topologicalOrder;
    expect(c1Order.indexOf('c1_audio_first')).toBeLessThan(c1Order.indexOf('c1_shot_director'));

    // C2: Stateful continuity with 2-branch continuity_critic_gate + commitEpisodeState
    const c2CriticEdges = CASE_BLUEPRINTS.C2.defaultGraph.edges.filter(
      (e) => e.source === 'c2_continuity_critic',
    );
    expect(c2CriticEdges.map((e) => e.sourceHandle).sort()).toEqual(['escalate', 'pass']);

    // C3: Parallel Cartesian fork from c3_split into N Hooks & Locked Product Body
    const c3SplitEdges = CASE_BLUEPRINTS.C3.defaultGraph.edges.filter((e) => e.source === 'c3_split');
    expect(c3SplitEdges).toHaveLength(2);

    // C4: Two-Pass Proxy -> Animatic -> Director Cut -> Pass 2 Master
    const c4Order = validateDag(CASE_BLUEPRINTS.C4.defaultGraph).topologicalOrder;
    expect(c4Order.indexOf('c4_pass1_proxy')).toBeLessThan(c4Order.indexOf('c4_director_cut'));
    expect(c4Order.indexOf('c4_director_cut')).toBeLessThan(c4Order.indexOf('c4_pass2_master'));

    // C5: Zero-Video-Gen (NO api_video_generator and NO flow_bridge_handoff!)
    const c5Types = CASE_BLUEPRINTS.C5.defaultGraph.nodes.map((n) => n.type);
    expect(c5Types).not.toContain('api_video_generator');
    expect(c5Types).not.toContain('flow_bridge_handoff');
    expect(c5Types.filter((t) => t === 'repurpose_localize_engine')).toHaveLength(2);

    // C6: Music BPM-First BEFORE Paired Keyframes & Match-Cut Gen
    const c6Order = validateDag(CASE_BLUEPRINTS.C6.defaultGraph).topologicalOrder;
    expect(c6Order.indexOf('c6_lyria_bpm')).toBeLessThan(c6Order.indexOf('c6_paired_kf'));
  });

  it('attaches Upstream Module #14 + Gate 1 Fact-Check cleanly to supported cases', () => {
    for (const caseId of ['C1', 'C2', 'C3', 'C6'] as CaseId[]) {
      const base = CASE_BLUEPRINTS[caseId].defaultGraph;
      const attached = attachUpstreamReferenceModule(base, caseId);
      expect(attached.nodes.length).toBe(base.nodes.length + 2);
      expect(attached.nodes.some((n) => n.type === 'reference_video_analyzer')).toBe(true);
      const dag = validateDag(attached);
      expect(dag.valid).toBe(true);
    }
  });

  it('exports 6 distinct valid case-specific n8n-workflow.json files with Self-Hosted Sticky Notes', () => {
    const exportedNodeFingerprints = new Set<string>();

    for (const bp of CASE_BLUEPRINT_LIST) {
      const n8n = exportBlueprintToN8n(bp.id);

      expect(n8n.id).toMatch(UUID_V4_REGEX);
      expect(n8n.settings.executionOrder).toBe('v1');
      expect(n8n.meta.flowforgeCaseId).toBe(bp.id);
      expect(n8n.meta.flowforgeWorkflowNodeCount).toBe(bp.nodeCount);

      // Exact workflow nodes + dedicated FlowBridge Enqueue nodes + 2 Sticky Notes
      const flowBridgeCount = bp.defaultGraph.nodes.filter(
        (n) => n.type === 'flow_bridge_handoff',
      ).length;
      expect(n8n.meta.bridgeEnqueueNodeCount).toBe(flowBridgeCount);
      expect(n8n.nodes.length).toBe(bp.nodeCount + n8n.meta.bridgeEnqueueNodeCount + 2);

      // Dedicated FlowBridge Enqueue nodes must precede every flow_bridge_handoff Wait node
      const dedicatedEnqueueNodes = n8n.nodes.filter((n) =>
        n.notes?.includes('FlowForge dedicated Bridge Enqueue'),
      );
      expect(dedicatedEnqueueNodes).toHaveLength(flowBridgeCount);
      for (const enq of dedicatedEnqueueNodes) {
        expect(enq.type).toBe('n8n-nodes-base.httpRequest');
        expect(enq.parameters.url).toBe('http://127.0.0.1:3001/api/bridge/n8n/enqueue');
        expect(String(enq.parameters.jsonBody ?? '')).toContain('$execution.resumeUrl');
      }

      const nodeNames = new Set(n8n.nodes.map((n) => n.name));
      expect(nodeNames.size).toBe(n8n.nodes.length);

      for (const node of n8n.nodes) {
        expect(node.id).toMatch(UUID_V4_REGEX);
        expect(node.type).toMatch(/^n8n-nodes-base\./);
        expect(node.typeVersion).toBeGreaterThan(0);
      }

      // Every connection source & target must match `nodes[].name` 100%!
      for (const [srcName, conn] of Object.entries(n8n.connections)) {
        expect(nodeNames.has(srcName), `Unknown connection source "${srcName}" in ${bp.id}`).toBe(true);
        for (const branch of conn.main) {
          for (const target of branch) {
            expect(
              nodeNames.has(target.node),
              `Unknown connection target "${target.node}" in ${bp.id}`,
            ).toBe(true);
          }
        }
      }

      // Sticky Note Self-Hosted warning mandatory
      const stickyNotes = n8n.nodes.filter((n) => n.type === 'n8n-nodes-base.stickyNote');
      expect(stickyNotes.length).toBeGreaterThanOrEqual(2);
      expect(
        stickyNotes.some((s) => String(s.parameters.content ?? '').includes('Self-Hosted')),
      ).toBe(true);

      // C2 `if` node must have 2 output branches: main[0] (pass) & main[1] (escalate)
      if (bp.id === 'C2') {
        const ifNode = n8n.nodes.find((n) => n.type === 'n8n-nodes-base.if');
        expect(ifNode).toBeDefined();
        const ifConn = n8n.connections[ifNode!.name];
        expect(ifConn?.main).toHaveLength(2);
        expect(ifConn?.main[0]?.length).toBeGreaterThan(0);
        expect(ifConn?.main[1]?.length).toBeGreaterThan(0);
      }

      // Ensure all 6 exported JSON topologies are distinct
      const fp = n8n.nodes
        .filter((n) => n.type !== 'n8n-nodes-base.stickyNote')
        .map((n) => `${n.name}:${n.type}`)
        .join('|');
      expect(exportedNodeFingerprints.has(fp)).toBe(false);
      exportedNodeFingerprints.add(fp);
    }
  });

  it('Smart Case Advisor Weighted Matrix recommends the exact right case per business goal', () => {
    expect(
      recommendCase({
        goal: 'storytelling_doc',
        continuityNeed: 'low',
        budgetTier: 'balanced',
        hasExistingMasterVideo: false,
        commercialProductFocus: false,
        targetMarketVietnam: true,
        rerollFactor: 2,
        durationSec: 60,
      }).topPick.caseId,
    ).toBe('C1');

    expect(
      recommendCase({
        goal: 'character_series',
        continuityNeed: 'high',
        budgetTier: 'balanced',
        hasExistingMasterVideo: false,
        commercialProductFocus: false,
        targetMarketVietnam: true,
        rerollFactor: 2,
        durationSec: 60,
      }).topPick.caseId,
    ).toBe('C2');

    expect(
      recommendCase({
        goal: 'ecommerce_ads',
        continuityNeed: 'low',
        budgetTier: 'balanced',
        hasExistingMasterVideo: false,
        commercialProductFocus: true,
        targetMarketVietnam: true,
        rerollFactor: 2.5,
        durationSec: 20,
      }).topPick.caseId,
    ).toBe('C3');

    expect(
      recommendCase({
        goal: 'flagship_cinematic',
        continuityNeed: 'medium',
        budgetTier: 'premium',
        hasExistingMasterVideo: false,
        commercialProductFocus: false,
        targetMarketVietnam: true,
        rerollFactor: 3,
        durationSec: 60,
      }).topPick.caseId,
    ).toBe('C4');

    expect(
      recommendCase({
        goal: 'repurpose_existing_master',
        continuityNeed: 'low',
        budgetTier: 'ultra_low',
        hasExistingMasterVideo: true,
        commercialProductFocus: false,
        targetMarketVietnam: true,
        rerollFactor: 1.5,
        durationSec: 60,
      }).topPick.caseId,
    ).toBe('C5');

    expect(
      recommendCase({
        goal: 'music_trailer_beatsync',
        continuityNeed: 'medium',
        budgetTier: 'balanced',
        hasExistingMasterVideo: false,
        commercialProductFocus: false,
        targetMarketVietnam: true,
        rerollFactor: 2,
        durationSec: 48,
      }).topPick.caseId,
    ).toBe('C6');
  });
});
