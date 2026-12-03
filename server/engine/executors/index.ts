import type { NodeExecutorRegistry } from '../types';
import {
  executeAudioTtsBgmEngine,
  executeBibleStateLoader,
  executeChannelSeriesTrigger,
  executeStoryScriptAgent,
} from './creative';
import {
  executeApiVideoGenerator,
  executeContactSheetKeyframer,
  executeFlowBridgeHandoff,
  executeShotPromptDirector,
} from './generation';
import {
  executeMultiChannelPublisher,
  executePostprodFfmpegAssembler,
} from './postprod-publish';
import {
  executeCompliancePackagingGate,
  executeContinuityCriticGate,
  executeHumanApprovalGate,
} from './qa-human';
import {
  executeReferenceVideoAnalyzer,
  executeRepurposeLocalizeEngine,
} from './specialized';

/**
 * Returns the complete 15-node real executor registry matching all 15 NodeTypes
 * defined in `shared/workflow.ts`.
 */
export function createDefaultExecutorRegistry(): NodeExecutorRegistry {
  return {
    channel_series_trigger: executeChannelSeriesTrigger,
    bible_state_loader: executeBibleStateLoader,
    story_script_agent: executeStoryScriptAgent,
    contact_sheet_keyframer: executeContactSheetKeyframer,
    shot_prompt_director: executeShotPromptDirector,
    audio_tts_bgm_engine: executeAudioTtsBgmEngine,
    api_video_generator: executeApiVideoGenerator,
    flow_bridge_handoff: executeFlowBridgeHandoff,
    continuity_critic_gate: executeContinuityCriticGate,
    human_approval_gate: executeHumanApprovalGate,
    postprod_ffmpeg_assembler: executePostprodFfmpegAssembler,
    compliance_packaging_gate: executeCompliancePackagingGate,
    multi_channel_publisher: executeMultiChannelPublisher,
    reference_video_analyzer: executeReferenceVideoAnalyzer,
    repurpose_localize_engine: executeRepurposeLocalizeEngine,
  };
}
