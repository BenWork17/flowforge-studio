import type { AspectRatio, AudioMode, CameraMovement } from './domain';

/**
 * Natural cinematic English camera direction phrases for EVERY `CameraMovement` enum
 * (plus `static_lock` alias). Ensures Google Flow prompts NEVER leak raw snake_case tokens.
 */
export const CAMERA_NATURAL_PHRASES: Record<CameraMovement | 'static_lock', string> = {
  static: 'locked-off static tripod shot',
  static_lock: 'locked-off static tripod shot',
  dolly_in: 'slow dolly-in',
  dolly_out: 'smooth dolly-out',
  pan_left: 'gentle pan left',
  pan_right: 'gentle pan right',
  tilt_up: 'slow tilt up',
  tilt_down: 'smooth tilt-down',
  orbit_slow: 'slow cinematic orbit',
  orbit_360_rapid: 'rapid 360-degree orbit',
  handheld_micro: 'subtle handheld camera movement',
  zoom_in: 'slow push-in zoom',
  zoom_out: 'gradual pull-back zoom',
};

export function cameraMovementToPhrase(camera: CameraMovement | 'static_lock' | string | undefined): string {
  if (!camera) return CAMERA_NATURAL_PHRASES.dolly_in;
  const key = String(camera).trim().toLowerCase() as keyof typeof CAMERA_NATURAL_PHRASES;
  if (key in CAMERA_NATURAL_PHRASES) {
    return CAMERA_NATURAL_PHRASES[key];
  }
  return String(camera).trim();
}

/**
 * Natural audio direction strings safe for Veo 3.1 / Gemini Omni 1.2 Google Flow prompts
 * AND compliant with `validateShotParameters` (voiceover_first no-lip-sync & C6 muted ambience).
 */
export function audioModeToCleanDirection(audioMode: AudioMode | string | undefined): string {
  switch (audioMode) {
    case 'voiceover_first':
      return 'Natural ambient environmental sound effects only, quiet closed lips, no spoken dialogue or lip movement';
    case 'lyria_bpm_grid':
      return 'Subtle muted ambient room tone only, no background music, no spoken dialogue';
    case 'native_dialogue_hero':
      return 'Intimate close-up natural spoken delivery with clear room ambience and subtle emotional breath';
    case 'silent_broll_music':
      return 'Atmospheric environmental soundscape only, no spoken dialogue or background music';
    default:
      return 'Natural ambient environmental sound effects only, no spoken dialogue or lip movement';
  }
}

export const C3_ZERO_REDESCRIPTION_PHRASE =
  'exact locked product from the reference image, preserve original packaging unmodified';

const RAW_CAMERA_ENUM_REGEX =
  /\b(dolly_in|dolly_out|pan_left|pan_right|tilt_up|tilt_down|orbit_slow|orbit_360_rapid|handheld_micro|zoom_in|zoom_out|static_lock)\b/gi;

const JARGON_LEAK_CHECKS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'dolly_in', pattern: /\bdolly_in\b/i },
  { label: 'dolly_out', pattern: /\bdolly_out\b/i },
  { label: 'pan_left', pattern: /\bpan_left\b/i },
  { label: 'pan_right', pattern: /\bpan_right\b/i },
  { label: 'tilt_up', pattern: /\btilt_up\b/i },
  { label: 'tilt_down', pattern: /\btilt_down\b/i },
  { label: 'orbit_slow', pattern: /\borbit_slow\b/i },
  { label: 'orbit_360_rapid', pattern: /\borbit_360_rapid\b/i },
  { label: 'handheld_micro', pattern: /\bhandheld_micro\b/i },
  { label: 'zoom_in', pattern: /\bzoom_in\b/i },
  { label: 'zoom_out', pattern: /\bzoom_out\b/i },
  { label: 'static_lock', pattern: /\bstatic_lock\b/i },
  { label: 'voiceover_first', pattern: /\bvoiceover_first\b/i },
  { label: 'native_dialogue_hero', pattern: /\bnative_dialogue_hero\b/i },
  { label: 'lyria_bpm_grid', pattern: /\blyria_bpm_grid\b/i },
  { label: 'silent_broll_music', pattern: /\bsilent_broll_music\b/i },
  { label: 'TTS track', pattern: /\bTTS\s+track\b/i },
  { label: 'synced to Lyria', pattern: /synced\s+to\s+Lyria/i },
  { label: 'beat-locked to Lyria', pattern: /beat-locked\s+to\s+Lyria/i },
  { label: 'Model: nano-banana', pattern: /Model:\s*nano-banana/i },
  { label: '$0.0336/1K', pattern: /\$0\.0336\s*\/\s*1K/i },
  { label: 'product_plate', pattern: /\bproduct_plate\b/i },
  { label: 'Cảnh mở đầu thiết lập bối cảnh', pattern: /Cảnh\s+mở\s+đầu\s+thiết\s+lập\s+bối\s+cảnh/i },
  { label: 'Cảnh cao trào giữ liên tục nhân vật', pattern: /Cảnh\s+cao\s+trào\s+giữ\s+liên\s+tục\s+nhân\s+vật/i },
  { label: 'Primary visual subject for', pattern: /Primary\s+visual\s+subject\s+for/i },
  { label: 'Locked scene location from Visual Bible', pattern: /Locked\s+scene\s+location\s+from\s+Visual\s+Bible/i },
  { label: '..', pattern: /\.\./ },
];

/**
 * Strips internal code tokens, raw camera enums, pricing strings, generic boilerplate,
 * and punctuation artifacts from any Google Flow / image prompt.
 */
export function sanitizeFlowPrompt(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';

  let text = raw.normalize('NFC');

  // 1. Strip parenthetical internal annotations first
  text = text
    .replace(/\(\s*voiceover_first[^)]*\)/gi, '')
    .replace(/\(\s*synced\s+to\s+Lyria[^)]*\)/gi, '')
    .replace(/\(\s*beat-locked\s+to\s+Lyria[^)]*\)/gi, '')
    .replace(/\(\s*<=?\s*6s[^)]*TTS\s+muted[^)]*\)/gi, '')
    .replace(/\(\s*\$\d+(?:\.\d+)?\s*\/\s*1K\s*\)/gi, '');

  // 2. Replace product_plate references cleanly while keeping C3 Zero-Redescription intact
  text = text
    .replace(/\bfrom\s+product_plate\s+reference\s+image\b/gi, 'from the reference image')
    .replace(/\bproduct_plate\s+reference\s+image\b/gi, 'reference image')
    .replace(/\bproduct_plate\b/gi, 'locked reference product');

  // 3. Replace raw camera enum identifiers with natural cinematic English phrases
  text = text.replace(RAW_CAMERA_ENUM_REGEX, (match) => {
    const key = match.toLowerCase() as keyof typeof CAMERA_NATURAL_PHRASES;
    return CAMERA_NATURAL_PHRASES[key] ?? match;
  });

  // 4. Strip internal model/pricing/audio code tokens
  text = text
    .replace(/\bModel:\s*nano-banana[^\n.;]*\.?/gi, '')
    .replace(/\$0\.0336\s*\/\s*1K/gi, '')
    .replace(/\bvoiceover_first\b/gi, '')
    .replace(/\bnative_dialogue_hero\b/gi, '')
    .replace(/\blyria_bpm_grid\b/gi, '')
    .replace(/\bsilent_broll_music\b/gi, '')
    .replace(/\bTTS\s+track\b/gi, '')
    .replace(/synced\s+to\s+Lyria(?:\s+\d+(?:\.\d+)?)?(?:\s+master\s+track)?/gi, '')
    .replace(/beat-locked\s+to\s+Lyria(?:\s+\d+(?:\.\d+)?)?(?:\s+track)?/gi, '');

  // 5. Strip generic fallback boilerplate
  text = text
    .replace(/Cảnh\s+mở\s+đầu\s+thiết\s+lập\s+bối\s+cảnh\.?/gi, '')
    .replace(/Cảnh\s+cao\s+trào\s+giữ\s+liên\s+tục\s+nhân\s+vật\.?/gi, '')
    .replace(/Primary\s+visual\s+subject\s+for\s+[^.,;\n]+[.,;]?/gi, '')
    .replace(/Primary\s+visual\s+subject\s+for/gi, '')
    .replace(/Locked\s+scene\s+location\s+from\s+Visual\s+Bible\.?/gi, '');

  // 6. Collapse duplicate words & broken punctuation
  text = text
    .replace(/\bshot\s+shot\b/gi, 'shot')
    .replace(/\(\s*\)/g, '')
    .replace(/\[\s*\]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\.{2,}/g, '.')
    .replace(/\.\s*\./g, '.')
    .replace(/:\s*\./g, '.')
    .replace(/,\s*\./g, '.')
    .replace(/\.\s*,/g, ',')
    .replace(/,\s*,+/g, ',')
    .replace(/\s+([.,;!?])/g, '$1')
    .replace(/^[\s,;.:-]+/, '')
    .trim();

  // One final collapse pass in case leading punctuation left double periods
  text = text.replace(/\.{2,}/g, '.').replace(/\s+/g, ' ').trim();

  if (text.length > 0 && !/[.!?]$/.test(text)) {
    text = `${text}.`;
  }

  return text;
}

/**
 * Inspects a compiled prompt and returns every detected raw enum, internal token,
 * boilerplate string, pricing leak, or double-period artifact. Empty array = clean.
 */
export function findPromptJargonLeaks(prompt: string): string[] {
  if (!prompt || typeof prompt !== 'string') return [];
  const leaks: string[] = [];
  for (const check of JARGON_LEAK_CHECKS) {
    if (check.pattern.test(prompt)) {
      leaks.push(check.label);
    }
  }
  return leaks;
}

export interface CleanFlowPromptInput {
  aspectRatio?: AspectRatio;
  framing?: string;
  cameraMovement?: CameraMovement | 'static_lock' | string;
  subject: string;
  action: string;
  environment?: string;
  lighting?: string;
  styleToken?: string;
  lensGrammar?: string;
  audioMode?: AudioMode;
  audioDirective?: string;
  productPlateLocked?: boolean;
  centerSafeFraming?: boolean;
}

function stripTrailingDot(value: string | undefined): string {
  return (value ?? '').trim().replace(/[.]+$/, '').trim();
}

/**
 * Composes a vivid, natural cinematic English Google Flow prompt:
 * `[Aspect/Framing] + [Natural Camera] + [Subject & Action] + [Setting/Environment] + [Lighting & Film Style] + [Clean Audio Direction]`
 * Guarantees C3 Zero-Redescription compliance when `productPlateLocked` is true and ZERO code leaks.
 */
export function compileCleanFlowPrompt(input: CleanFlowPromptInput): string {
  const aspect = input.aspectRatio ?? '9:16';
  const defaultFraming =
    aspect === '9:16'
      ? input.centerSafeFraming
        ? 'Vertical 9:16 cinematic frame with center-safe subject composition'
        : 'Vertical 9:16 cinematic frame'
      : aspect === '16:9'
        ? input.centerSafeFraming
          ? 'Widescreen 16:9 cinematic frame with center-safe focal framing'
          : 'Widescreen 16:9 cinematic frame'
        : 'Square 1:1 cinematic frame';

  const framing = stripTrailingDot(input.framing) || defaultFraming;

  const isLockedProduct = Boolean(input.productPlateLocked);
  const effectiveCamera =
    isLockedProduct && String(input.cameraMovement ?? '').toLowerCase() === 'orbit_360_rapid'
      ? 'slow 15-degree studio dolly-in keeping the front of the product facing the lens'
      : cameraMovementToPhrase(input.cameraMovement ?? 'dolly_in');

  const rawSubject = stripTrailingDot(sanitizeFlowPrompt(input.subject));
  const rawAction = stripTrailingDot(sanitizeFlowPrompt(input.action));
  const rawEnvironment = stripTrailingDot(sanitizeFlowPrompt(input.environment ?? ''));
  const rawLighting = stripTrailingDot(sanitizeFlowPrompt(input.lighting ?? ''));
  const rawStyle = stripTrailingDot(sanitizeFlowPrompt(input.styleToken ?? ''));
  const rawLens = stripTrailingDot(sanitizeFlowPrompt(input.lensGrammar ?? ''));

  const subjectSegment = isLockedProduct
    ? rawSubject && !rawSubject.toLowerCase().includes('preserve original packaging unmodified')
      ? `${C3_ZERO_REDESCRIPTION_PHRASE}, featuring ${rawSubject}`
      : C3_ZERO_REDESCRIPTION_PHRASE
    : rawSubject || 'Expressive lead character in a vivid dramatic moment';

  const actionClause = rawAction ? `, ${rawAction}` : '';

  const envClause = rawEnvironment
    ? /^(in|at|inside|on|amid|under|along|beside|within|across)\b/i.test(rawEnvironment)
      ? ` ${rawEnvironment}`
      : ` set in ${rawEnvironment}`
    : '';

  const visualSegments: string[] = [
    `${framing}, ${effectiveCamera} capturing ${subjectSegment}${actionClause}${envClause}`,
  ];

  const styleParts = [rawStyle, rawLens].filter(Boolean);
  if (rawLighting && styleParts.length > 0) {
    visualSegments.push(`Lit with ${rawLighting}; ${styleParts.join(', ')}`);
  } else if (rawLighting) {
    visualSegments.push(`Lit with ${rawLighting}`);
  } else if (styleParts.length > 0) {
    visualSegments.push(styleParts.join(', '));
  }

  const audioDir =
    stripTrailingDot(sanitizeFlowPrompt(input.audioDirective ?? '')) ||
    audioModeToCleanDirection(input.audioMode ?? 'voiceover_first');
  visualSegments.push(audioDir);

  return sanitizeFlowPrompt(visualSegments.join('. '));
}
