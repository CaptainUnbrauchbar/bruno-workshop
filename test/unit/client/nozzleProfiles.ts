// The server's process profiles as the bridge lists them per nozzle (OrcaSlicer's presets for the P2S, each with and
// without tree supports; the owner's list of 2026-12-20), with the fields of a bridge that knows the nozzle.
import type { SlicingProfile, SlicingProfileList } from '../../../src/shared/bridgeSlicing';

const LABELS: Record<string, string> = {
  high_quality: 'High Quality',
  balanced_quality: 'Balanced Quality',
  standard: 'Standard',
};

export function orca(mm: number, variant: string, supports: boolean, nozzle = 0.4): SlicingProfile {
  const base = `${mm.toFixed(2)}mm ${LABELS[variant] ?? variant} @BBL P2S${nozzle === 0.4 ? '' : ` ${nozzle} nozzle`}`;
  // As the bridge names the server's copies: OrcaSlicer's name, tree supports, then " (server)".
  const name = `${base}${supports ? ' - tree supports' : ''} (server)`;
  return {
    id: `server:${name}`,
    name,
    source: 'server',
    layer_height_mm: mm,
    supports,
    support_type: supports ? 'tree(auto)' : null,
    inherits: base,
    speed: variant === 'high_quality' || variant === 'standard' ? variant : null,
    quality: null,
    tree_supports: supports,
    variant,
  };
}

const both = (mm: number, variant: string, nozzle: number) => [
  orca(mm, variant, false, nozzle),
  orca(mm, variant, true, nozzle),
];

export const NOZZLE_PROFILES: Record<'0.2' | '0.4' | '0.6' | '0.8', SlicingProfile[]> = {
  '0.4': [
    ...both(0.16, 'high_quality', 0.4),
    ...both(0.16, 'standard', 0.4),
    ...both(0.2, 'high_quality', 0.4),
    ...both(0.2, 'standard', 0.4),
    ...both(0.24, 'standard', 0.4),
  ],
  '0.2': [
    ...both(0.08, 'high_quality', 0.2),
    ...both(0.1, 'standard', 0.2),
    ...both(0.12, 'balanced_quality', 0.2),
  ],
  '0.6': [
    ...both(0.18, 'balanced_quality', 0.6),
    ...both(0.24, 'balanced_quality', 0.6),
    ...both(0.3, 'standard', 0.6),
  ],
  '0.8': [
    ...both(0.24, 'balanced_quality', 0.8),
    ...both(0.32, 'balanced_quality', 0.8),
    ...both(0.4, 'standard', 0.8),
  ],
};

export function profileList(
  profiles: SlicingProfile[],
  nozzle?: SlicingProfileList['nozzle'],
): SlicingProfileList {
  return {
    profiles,
    machine: 'P2S 0.4 nozzle',
    max_model_bytes: 104_857_600,
    formats: ['stl'],
    mock: false,
    ...(nozzle ? { nozzle } : {}),
  };
}
