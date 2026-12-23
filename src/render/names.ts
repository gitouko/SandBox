/** What a part of the picture is called where the interface names it (0.3.4), from the compositor's own word for it. */

import { EFFECT_INFO, isEffectKind } from '../core/effects.ts';
import { TRANSITION_INFO, isTransitionKind } from '../core/transitions.ts';
import { COMPOSITE_LABELS, type CompositeMode } from '../core/compositing.ts';
import { COMPOSITOR_INFO, type CompositorKind } from '../core/compositors.ts';

export function drawnName(what: string): string {
  const [type, id] = what.split(':');
  if (type === 'transition' && isTransitionKind(id)) return `the ${TRANSITION_INFO[id].name} transition`;
  if (type === 'mode') return `the ${COMPOSITE_LABELS[id as CompositeMode] ?? id} compositing mode`;
  if (type === 'compositor') return `the ${COMPOSITOR_INFO[id as CompositorKind]?.name ?? id} compositor`;
  if (type === 'generator') return 'generated media';
  if (type === 'mask') return 'Pan/Crop masks';
  if (type === 'halo') return 'Track Motion shadows and glows';
  return isEffectKind(type) ? `the ${EFFECT_INFO[type].name} effect` : type;
}
