import type { NodeId, Role } from '../../engine/src/types';

export const VIEW_WIDTH = 900;
export const VIEW_HEIGHT = 640;
export const CENTER_X = VIEW_WIDTH / 2;
export const CENTER_Y = VIEW_HEIGHT / 2;
export const RING_RADIUS = 215;
export const NODE_RADIUS = 38;

export const ROLE_COLORS: Record<Role, string> = {
  follower: '#4a6fa5',
  candidate: '#d9a441',
  leader: '#3fa96b',
};

export const ROLE_LABELS: Record<Role, string> = {
  follower: 'follower',
  candidate: 'candidate',
  leader: 'leader',
};

/** Distinct colours for log entry terms, cycled by term number. */
const TERM_PALETTE = [
  '#8e6bbf',
  '#c2607a',
  '#3d8f9c',
  '#b98a3c',
  '#5b8f4a',
  '#a0533c',
  '#4f6fb0',
  '#9c4f8a',
];

export function termColor(term: number): string {
  return TERM_PALETTE[Math.abs(term) % TERM_PALETTE.length] as string;
}

export const MESSAGE_COLORS: Record<string, string> = {
  requestVote: '#d9a441',
  requestVoteReply: '#b98a3c',
  appendEntries: '#3fa96b',
  appendEntriesReply: '#4a6fa5',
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
