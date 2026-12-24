/**
 * LLM attacker adapter.
 *
 * Asks an OpenAI-compatible chat completions endpoint for one JSON chaos
 * action, validates the reply, and falls back to the random attacker when the
 * reply is missing, unparseable, not a known action, or not valid for the
 * current snapshot. Token usage is recorded for every decision, including
 * fallbacks.
 *
 * The endpoint URL, model and key come from environment variables and are
 * never written to disk or included in an error message. The HTTP client is
 * injected, so nothing here performs network I/O on its own and the whole
 * adapter is unit-testable with a fake client.
 */

import type { ClusterStateSnapshot } from '../chaos';
import type { NodeId } from '../types';
import { RandomAttacker } from './random';
import type { Attacker, AttackerDecision } from './types';

const ALL_IDS: readonly NodeId[] = [0, 1, 2, 3, 4];

/** Environment variables the adapter reads. */
export const LLM_ENV = {
  url: 'RAFT_LLM_URL',
  model: 'RAFT_LLM_MODEL',
  key: 'RAFT_LLM_KEY',
} as const;

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature: number;
  /** Asks an OpenAI-compatible endpoint for a JSON object reply. */
  response_format: { type: 'json_object' };
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ChatCompletionResponse {
  content: string;
  usage?: Partial<TokenUsage>;
}

/**
 * The only thing this module needs from the network. Injecting it keeps the
 * adapter testable and keeps real API calls out of unit tests.
 */
export interface ChatCompletionClient {
  complete(request: ChatCompletionRequest): Promise<ChatCompletionResponse>;
}

export interface LlmAttackerOptions {
  client: ChatCompletionClient;
  /** Endpoint URL. Defaults to `process.env.RAFT_LLM_URL`. */
  url?: string;
  /** Model name. Defaults to `process.env.RAFT_LLM_MODEL`. */
  model?: string;
  /** API key. Defaults to `process.env.RAFT_LLM_KEY`. */
  apiKey?: string;
  /** Used for the fallback attacker. */
  seed: number;
  /** Records a warning for every fallback and configuration problem. */
  onWarning?: (message: string) => void;
}

/** One decision together with how it was reached and what it cost. */
export interface LlmDecisionRecord {
  decision: AttackerDecision;
  /** 'llm' when the model reply was accepted, 'fallback' otherwise. */
  source: 'llm' | 'fallback';
  /** Raw text the model returned, when a call was made. */
  rawContent: string | null;
  /** Why the fallback was used, or null when the reply was accepted. */
  fallbackReason: string | null;
  /** Token usage for this decision; zeros when no call was made. */
  usage: TokenUsage;
}

export const ZERO_USAGE: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

const SYSTEM_PROMPT = [
  'You attack a 5-node Raft cluster. Given the cluster state as JSON, reply with',
  'exactly one JSON object describing one action, and nothing else.',
  '',
  'Allowed actions:',
  '{"type":"kill_node","node":0..4}',
  '{"type":"revive_node","node":0..4}',
  '{"type":"partition","groups":[[nodes...],[nodes...]]}',
  '{"type":"heal"}',
  '{"type":"set_drop_rate","dropRate":0..1}',
  '{"type":"client_write","key":"string","value":number}',
  '{"type":"wait"}',
  '',
  'Choose actions that break Raft safety: isolate a leader from its quorum,',
  'kill nodes just after they vote, or starve elections with a high drop rate.',
].join('\n');

function isNodeId(value: unknown): value is NodeId {
  return typeof value === 'number' && Number.isInteger(value) && ALL_IDS.includes(value as NodeId);
}

/**
 * Validates a parsed reply against the current snapshot. Returns the action,
 * or a reason string explaining why it was rejected.
 */
export function validateAction(
  value: unknown,
  snapshot: ClusterStateSnapshot,
): { action: AttackerDecision } | { reason: string } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { reason: 'reply is not a JSON object' };
  }
  const candidate = value as Record<string, unknown>;

  switch (candidate.type) {
    case 'wait':
      return { action: { type: 'wait' } };

    case 'kill_node':
      if (!isNodeId(candidate.node)) return { reason: 'kill_node needs a node id 0..4' };
      if (!snapshot.nodes[candidate.node]?.alive) return { reason: 'node is already down' };
      return { action: { type: 'kill_node', node: candidate.node } };

    case 'revive_node':
      if (!isNodeId(candidate.node)) return { reason: 'revive_node needs a node id 0..4' };
      if (snapshot.nodes[candidate.node]?.alive) return { reason: 'node is already up' };
      return { action: { type: 'revive_node', node: candidate.node } };

    case 'partition': {
      const groups = candidate.groups;
      if (!Array.isArray(groups) || groups.length < 2) {
        return { reason: 'partition needs at least two groups' };
      }
      const seen = new Set<NodeId>();
      const parsed: NodeId[][] = [];
      for (const group of groups) {
        if (!Array.isArray(group) || group.length === 0) {
          return { reason: 'every partition group needs at least one node' };
        }
        const nodes: NodeId[] = [];
        for (const node of group) {
          if (!isNodeId(node)) return { reason: 'partition groups may only contain node ids 0..4' };
          if (seen.has(node)) return { reason: 'a node appears in more than one group' };
          seen.add(node);
          nodes.push(node);
        }
        parsed.push(nodes);
      }
      return { action: { type: 'partition', groups: parsed } };
    }

    case 'heal':
      return { action: { type: 'heal' } };

    case 'set_drop_rate': {
      const rate = candidate.dropRate;
      if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 1) {
        return { reason: 'dropRate must be a number within [0, 1]' };
      }
      return { action: { type: 'set_drop_rate', dropRate: rate } };
    }

    case 'client_write': {
      if (typeof candidate.key !== 'string' || candidate.key.length === 0) {
        return { reason: 'client_write needs a non-empty key' };
      }
      if (typeof candidate.value !== 'number' || !Number.isFinite(candidate.value)) {
        return { reason: 'client_write needs a finite number value' };
      }
      if (snapshot.leader === null) return { reason: 'no leader to accept a write' };
      return { action: { type: 'client_write', key: candidate.key, value: candidate.value } };
    }

    default:
      return { reason: `unknown action type ${String(candidate.type)}` };
  }
}

function normaliseUsage(usage: Partial<TokenUsage> | undefined): TokenUsage {
  const promptTokens = typeof usage?.promptTokens === 'number' ? usage.promptTokens : 0;
  const completionTokens = typeof usage?.completionTokens === 'number' ? usage.completionTokens : 0;
  const totalTokens =
    typeof usage?.totalTokens === 'number' ? usage.totalTokens : promptTokens + completionTokens;
  return { promptTokens, completionTokens, totalTokens };
}

/** Strips ```json fences some models wrap their reply in. */
function stripFences(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('```')) return trimmed;
  return trimmed.replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```$/, '').trim();
}

export class LlmAttacker implements Attacker {
  readonly name = 'llm';
  private readonly client: ChatCompletionClient;
  private readonly url: string;
  private readonly model: string;
  private readonly apiKey: string;
  private readonly fallback: RandomAttacker;
  private readonly warn: (message: string) => void;
  private readonly records: LlmDecisionRecord[] = [];

  constructor(options: LlmAttackerOptions) {
    this.client = options.client;
    this.url = options.url ?? process.env[LLM_ENV.url] ?? '';
    this.model = options.model ?? process.env[LLM_ENV.model] ?? '';
    this.apiKey = options.apiKey ?? process.env[LLM_ENV.key] ?? '';
    this.fallback = new RandomAttacker({ seed: options.seed });
    this.warn = options.onWarning ?? (() => {});
  }

  /** Every decision so far, with its token usage. */
  usageLog(): LlmDecisionRecord[] {
    return this.records.map((record) => ({ ...record, usage: { ...record.usage } }));
  }

  /** Total tokens spent across all decisions. */
  totalUsage(): TokenUsage {
    return this.records.reduce<TokenUsage>(
      (sum, record) => ({
        promptTokens: sum.promptTokens + record.usage.promptTokens,
        completionTokens: sum.completionTokens + record.usage.completionTokens,
        totalTokens: sum.totalTokens + record.usage.totalTokens,
      }),
      { ...ZERO_USAGE },
    );
  }

  /**
   * Synchronous entry point required by the `Attacker` interface.
   *
   * A model call cannot be awaited here, so this returns the decision already
   * produced by `decideAsync` for the same snapshot, and otherwise falls back
   * to the random attacker. Call `decideAsync` when a real client is wired in.
   */
  decide(snapshot: ClusterStateSnapshot): AttackerDecision {
    const prepared = this.prepared;
    this.prepared = null;
    if (prepared && prepared.tick === snapshot.tick) return prepared.record.decision;
    return this.fallback.decide(snapshot);
  }

  private prepared: { tick: number; record: LlmDecisionRecord } | null = null;

  /** Asks the model for one action and records the result. */
  async decideAsync(snapshot: ClusterStateSnapshot): Promise<LlmDecisionRecord> {
    const record = await this.askModel(snapshot);
    this.records.push(record);
    this.prepared = { tick: snapshot.tick, record };
    return record;
  }

  private async askModel(snapshot: ClusterStateSnapshot): Promise<LlmDecisionRecord> {
    const missing = [
      this.url ? null : LLM_ENV.url,
      this.model ? null : LLM_ENV.model,
      this.apiKey ? null : LLM_ENV.key,
    ].filter((name): name is string => name !== null);

    if (missing.length > 0) {
      const reason = `missing configuration: ${missing.join(', ')}`;
      this.warn(reason);
      return this.fallbackRecord(snapshot, reason, null, ZERO_USAGE);
    }

    let response: ChatCompletionResponse;
    try {
      response = await this.client.complete({
        model: this.model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(snapshot) },
        ],
        temperature: 0,
        response_format: { type: 'json_object' },
      });
    } catch (error) {
      // The error text may come from the transport; never echo the key.
      const reason = `request failed: ${error instanceof Error ? error.message : String(error)}`;
      this.warn(reason);
      return this.fallbackRecord(snapshot, reason, null, ZERO_USAGE);
    }

    const usage = normaliseUsage(response.usage);
    const rawContent = typeof response.content === 'string' ? response.content : '';

    let parsed: unknown;
    try {
      parsed = JSON.parse(stripFences(rawContent));
    } catch {
      const reason = 'reply is not valid JSON';
      this.warn(reason);
      return this.fallbackRecord(snapshot, reason, rawContent, usage);
    }

    const validated = validateAction(parsed, snapshot);
    if ('reason' in validated) {
      this.warn(validated.reason);
      return this.fallbackRecord(snapshot, validated.reason, rawContent, usage);
    }

    return {
      decision: validated.action,
      source: 'llm',
      rawContent,
      fallbackReason: null,
      usage,
    };
  }

  private fallbackRecord(
    snapshot: ClusterStateSnapshot,
    reason: string,
    rawContent: string | null,
    usage: TokenUsage,
  ): LlmDecisionRecord {
    return {
      decision: this.fallback.decide(snapshot),
      source: 'fallback',
      rawContent,
      fallbackReason: reason,
      usage,
    };
  }
}

/**
 * Default client over `fetch` for an OpenAI-compatible endpoint.
 *
 * The key is read from the environment at call time and sent only in the
 * Authorization header; it is never logged. Injecting a fake client in tests
 * means this code path is never exercised by `npm test`.
 */
export function createFetchClient(options: {
  url: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
}): ChatCompletionClient {
  const doFetch = options.fetchImpl ?? fetch;
  return {
    async complete(request) {
      const response = await doFetch(options.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${options.apiKey}`,
        },
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        throw new Error(`endpoint returned HTTP ${response.status}`);
      }
      const body = (await response.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      return {
        content: body.choices?.[0]?.message?.content ?? '',
        usage: {
          promptTokens: body.usage?.prompt_tokens ?? 0,
          completionTokens: body.usage?.completion_tokens ?? 0,
          totalTokens: body.usage?.total_tokens ?? 0,
        },
      };
    },
  };
}
