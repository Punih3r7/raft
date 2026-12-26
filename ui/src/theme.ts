import type { NodeId, Role } from '../../engine/src/types';

/**
 * Geometry for the ring. The viewBox is deliberately narrow so that on a
 * phone the whole ring still scales to a readable size: at a 360px viewport
 * width the scale is about 0.75, which keeps 13px SVG text near 10px on screen.
 * The height is trimmed to the drawn extent (node arcs at the top, log strips
 * at the bottom) so the panel carries no dead band on a wide screen.
 */
export const VIEW_WIDTH = 480;
export const VIEW_HEIGHT = 430;
export const CENTER_X = VIEW_WIDTH / 2;
export const CENTER_Y = 215;
export const RING_RADIUS = 150;
export const NODE_RADIUS = 30;
/** Term accent ring, drawn just outside the node disc. */
export const TERM_RING_RADIUS = NODE_RADIUS + 5;
/** Election-timeout countdown arc, drawn outside the term ring. */
export const TIMEOUT_ARC_RADIUS = NODE_RADIUS + 11;

/** Log strip cells, sized to fit 12 entries under a node without overlapping. */
export const LOG_CELL = 8;
export const LOG_GAP = 2;
export const LOG_MAX_CELLS = 12;
/** Empty slot behind each log cell, so the strip reads as a strip when short. */
export const LOG_SLOT_COLOR = '#18222e';

/**
 * Node disc colours. Each role is a two-stop gradient, lit from the top left,
 * so the disc reads as a lit instrument rather than a flat chip. The fills are
 * bright and the labels are dark ink, which gives far better contrast than
 * white on a mid-tone fill: dark ink on these lights measures 8.8:1 (follower),
 * 13.1:1 (candidate) and 13.3:1 (leader).
 */
export interface RoleColor {
  /** Top-left highlight stop. */
  light: string;
  /** Bottom-right shade stop. */
  dark: string;
  /** Soft halo drawn behind the disc. */
  glow: string;
}

export const ROLE_COLORS: Record<Role, RoleColor> = {
  follower: { light: '#7fb2ff', dark: '#4a7fd6', glow: '#4a7fd6' },
  candidate: { light: '#ffcf6b', dark: '#e89a2b', glow: '#e89a2b' },
  leader: { light: '#5ff0b0', dark: '#22b37a', glow: '#3ddc97' },
};

/** Crashed node: same lit shape, drained of colour. */
export const DOWN_COLOR: RoleColor = {
  light: '#8b97a8',
  dark: '#566173',
  glow: '#566173',
};

export const ROLE_LABELS: Record<Role, string> = {
  follower: 'follower',
  candidate: 'candidate',
  leader: 'leader',
};

/**
 * One accent colour per Raft term. The palette cycles, so a term number is
 * only unique within eight terms; the number is always printed alongside.
 */
const TERM_PALETTE = [
  '#4cc9f0',
  '#f2b84b',
  '#c77dff',
  '#3ddc97',
  '#ff7b9c',
  '#8ea8ff',
  '#ff9f5a',
  '#5eead4',
];

export function termColor(term: number): string {
  return TERM_PALETTE[Math.abs(term) % TERM_PALETTE.length] as string;
}

/** Log cell fills. The three states are the whole point of the strip. */
export const STATUS_COLORS = {
  committed: '#3ddc97',
  replicated: '#f2b84b',
  uncommitted: '#4a5a6e',
} as const;

export const STATUS_LABELS = {
  committed: 'committed',
  replicated: 'replicated',
  uncommitted: 'uncommitted',
} as const;

/** Outline used when a node's entry at an index differs from the leader's. */
export const DIVERGED_COLOR = '#ff5d5d';

export const MESSAGE_COLORS: Record<string, string> = {
  requestVote: '#f2b84b',
  requestVoteReply: '#b98a3c',
  appendEntries: '#3ddc97',
  appendEntriesReply: '#4cc9f0',
};

export interface Point {
  x: number;
  y: number;
}

/** Fixed ring position for a node, starting at the top and going clockwise. */
export function nodePosition(id: NodeId): Point {
  const angle = -Math.PI / 2 + (id * 2 * Math.PI) / 5;
  return {
    x: CENTER_X + RING_RADIUS * Math.cos(angle),
    y: CENTER_Y + RING_RADIUS * Math.sin(angle),
  };
}

/** Clockwise arc from the top of a circle, covering `fraction` of the turn. */
export function arcPath(cx: number, cy: number, r: number, fraction: number): string {
  const clamped = Math.min(Math.max(fraction, 0), 1);
  if (clamped <= 0) return '';
  if (clamped >= 1) {
    return `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx} ${cy + r} A ${r} ${r} 0 1 1 ${cx} ${cy - r}`;
  }

  const angle = -Math.PI / 2 + clamped * 2 * Math.PI;
  const x = cx + r * Math.cos(angle);
  const y = cy + r * Math.sin(angle);
  const largeArc = clamped > 0.5 ? 1 : 0;
  return `M ${cx} ${cy - r} A ${r} ${r} 0 ${largeArc} 1 ${x} ${y}`;
}
