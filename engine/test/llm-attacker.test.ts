import { describe, expect, it, vi } from 'vitest';
import {
  LLM_ENV,
  LlmAttacker,
  ZERO_USAGE,
  createFetchClient,
  validateAction,
  type ChatCompletionClient,
  type ChatCompletionRequest,
  type ChatCompletionResponse,
  type LlmAttackerOptions,
} from '../src/attackers/llm';
import type { ClusterStateSnapshot } from '../src/chaos';
import type { NodeId } from '../src/types';

/** Snapshot with every node alive, N4 leading, no votes granted yet. */
function healthySnapshot(overrides: Partial<ClusterStateSnapshot> = {}): ClusterStateSnapshot {
  const ids: NodeId[] = [0, 1, 2, 3, 4];
  return {
    tick: 40,
    seed: 1,
    leader: 4,
    nodes: ids.map((id) => ({
      id,
      alive: true,
      role: id === 4 ? 'leader' : 'follower',
      term: 2,
      commitIndex: 0,
      logLength: 0,
      votedFor: id === 4 ? id : null,
    })),
    dropRate: 0,
    blockedLinks: 0,
    inFlight: 0,
    violations: 0,
    ...overrides,
  };
}

/** Snapshot where N0 and N1 are down. */
function degradedSnapshot(): ClusterStateSnapshot {
  const base = healthySnapshot();
  return {
    ...base,
    nodes: base.nodes.map((node) =>
      node.id === 0 || node.id === 1 ? { ...node, alive: false, role: 'follower' } : node,
    ),
  };
}

/** Records every request and returns canned responses in order. */
function fakeClient(responses: Array<ChatCompletionResponse | Error>): {
  client: ChatCompletionClient;
  requests: ChatCompletionRequest[];
} {
  const requests: ChatCompletionRequest[] = [];
  let index = 0;
  const client: ChatCompletionClient = {
    async complete(request) {
      requests.push(request);
      const next = responses[Math.min(index, responses.length - 1)];
      index += 1;
      if (next instanceof Error) throw next;
      return next as ChatCompletionResponse;
    },
  };
  return { client, requests };
}

function reply(content: string, usage?: ChatCompletionResponse['usage']): ChatCompletionResponse {
  return usage === undefined ? { content } : { content, usage };
}

function attacker(
  client: ChatCompletionClient,
  overrides: Partial<LlmAttackerOptions> = {},
): LlmAttacker {
  return new LlmAttacker({
    client,
    seed: 1,
    url: 'https://example.invalid/v1/chat/completions',
    model: 'test-model',
    apiKey: 'test-key-not-real',
    ...overrides,
  });
}

describe('validateAction', () => {
  it('accepts every action type', () => {
    const snapshot = degradedSnapshot();

    expect(validateAction({ type: 'wait' }, snapshot)).toEqual({ action: { type: 'wait' } });
    expect(validateAction({ type: 'kill_node', node: 2 }, snapshot)).toEqual({
      action: { type: 'kill_node', node: 2 },
    });
    expect(validateAction({ type: 'revive_node', node: 0 }, snapshot)).toEqual({
      action: { type: 'revive_node', node: 0 },
    });
    expect(validateAction({ type: 'heal' }, snapshot)).toEqual({ action: { type: 'heal' } });
    expect(validateAction({ type: 'set_drop_rate', dropRate: 0.5 }, snapshot)).toEqual({
      action: { type: 'set_drop_rate', dropRate: 0.5 },
    });
  });

  it('accepts a two-group partition and normalises it', () => {
    const result = validateAction({ type: 'partition', groups: [[4, 0], [1, 2, 3]] }, healthySnapshot());

    expect(result).toEqual({ action: { type: 'partition', groups: [[4, 0], [1, 2, 3]] } });
  });

  it('accepts a client write when a leader exists', () => {
    const result = validateAction({ type: 'client_write', key: 'a', value: 1 }, healthySnapshot());

    expect(result).toEqual({ action: { type: 'client_write', key: 'a', value: 1 } });
  });

  it('rejects a reply that is not a JSON object', () => {
    for (const value of [null, 42, 'kill_node', [1, 2]]) {
      const result = validateAction(value, healthySnapshot());
      expect('reason' in result).toBe(true);
    }
  });

  it('rejects an unknown action type', () => {
    const result = validateAction({ type: 'launch_missiles' }, healthySnapshot());

    expect(result).toEqual({ reason: 'unknown action type launch_missiles' });
  });

  it('rejects node ids outside 0..4 and non-integers', () => {
    for (const node of [9, -1, 1.5, '2', null]) {
      const result = validateAction({ type: 'kill_node', node }, healthySnapshot());
      expect(result).toEqual({ reason: 'kill_node needs a node id 0..4' });
    }
  });

  it('rejects killing a node that is already down', () => {
    const result = validateAction({ type: 'kill_node', node: 0 }, degradedSnapshot());

    expect(result).toEqual({ reason: 'node is already down' });
  });

  it('rejects reviving a node that is already up', () => {
    const result = validateAction({ type: 'revive_node', node: 3 }, healthySnapshot());

    expect(result).toEqual({ reason: 'node is already up' });
  });

  it('rejects malformed partitions', () => {
    const snapshot = healthySnapshot();

    expect(validateAction({ type: 'partition', groups: [[0]] }, snapshot)).toEqual({
      reason: 'partition needs at least two groups',
    });
    expect(validateAction({ type: 'partition', groups: [[0], []] }, snapshot)).toEqual({
      reason: 'every partition group needs at least one node',
    });
    expect(validateAction({ type: 'partition', groups: [[0, 1], [1, 2]] }, snapshot)).toEqual({
      reason: 'a node appears in more than one group',
    });
    expect(validateAction({ type: 'partition', groups: [[0], [9]] }, snapshot)).toEqual({
      reason: 'partition groups may only contain node ids 0..4',
    });
  });

  it('rejects a drop rate outside [0, 1]', () => {
    for (const dropRate of [-0.1, 1.1, Number.NaN, '0.5']) {
      const result = validateAction({ type: 'set_drop_rate', dropRate }, healthySnapshot());
      expect(result).toEqual({ reason: 'dropRate must be a number within [0, 1]' });
    }
  });

  it('rejects a client write without a leader', () => {
    const result = validateAction(
      { type: 'client_write', key: 'a', value: 1 },
      healthySnapshot({ leader: null }),
    );

    expect(result).toEqual({ reason: 'no leader to accept a write' });
  });

  it('rejects a client write with a bad key or value', () => {
    const snapshot = healthySnapshot();

    expect(validateAction({ type: 'client_write', key: '', value: 1 }, snapshot)).toEqual({
      reason: 'client_write needs a non-empty key',
    });
    expect(validateAction({ type: 'client_write', key: 'a', value: Number.NaN }, snapshot)).toEqual({
      reason: 'client_write needs a finite number value',
    });
  });
});

describe('llm attacker: valid replies', () => {
  it('uses the model action and records its usage', async () => {
    const { client, requests } = fakeClient([
      reply('{"type":"kill_node","node":1}', {
        promptTokens: 120,
        completionTokens: 18,
        totalTokens: 138,
      }),
    ]);
    const instance = attacker(client);

    const record = await instance.decideAsync(healthySnapshot());

    expect(record.source).toBe('llm');
    expect(record.decision).toEqual({ type: 'kill_node', node: 1 });
    expect(record.fallbackReason).toBeNull();
    expect(record.usage).toEqual({ promptTokens: 120, completionTokens: 18, totalTokens: 138 });
    expect(requests).toHaveLength(1);
  });

  it('sends the model, the snapshot and a JSON response format', async () => {
    const { client, requests } = fakeClient([reply('{"type":"heal"}')]);
    const snapshot = healthySnapshot();

    await attacker(client).decideAsync(snapshot);

    const request = requests[0]!;
    expect(request.model).toBe('test-model');
    expect(request.response_format).toEqual({ type: 'json_object' });
    expect(request.messages[0]!.role).toBe('system');
    expect(request.messages[1]!.role).toBe('user');
    expect(request.messages[1]!.content).toBe(JSON.stringify(snapshot));
  });

  it('accepts a reply wrapped in markdown fences', async () => {
    const { client } = fakeClient([reply('```json\n{"type":"set_drop_rate","dropRate":0.8}\n```')]);

    const record = await attacker(client).decideAsync(healthySnapshot());

    expect(record.source).toBe('llm');
    expect(record.decision).toEqual({ type: 'set_drop_rate', dropRate: 0.8 });
  });

  it('treats a wait as a valid decision', async () => {
    const { client } = fakeClient([reply('{"type":"wait"}')]);

    const record = await attacker(client).decideAsync(healthySnapshot());

    expect(record.source).toBe('llm');
    expect(record.decision).toEqual({ type: 'wait' });
  });

  it('records one entry per decision and totals the usage', async () => {
    const { client } = fakeClient([
      reply('{"type":"heal"}', { promptTokens: 10, completionTokens: 2, totalTokens: 12 }),
      reply('{"type":"heal"}', { promptTokens: 20, completionTokens: 3, totalTokens: 23 }),
    ]);
    const instance = attacker(client);

    await instance.decideAsync(healthySnapshot());
    await instance.decideAsync(healthySnapshot({ tick: 41 }));

    expect(instance.usageLog()).toHaveLength(2);
    expect(instance.totalUsage()).toEqual({ promptTokens: 30, completionTokens: 5, totalTokens: 35 });
  });

  it('fills in a missing total from the parts', async () => {
    const { client } = fakeClient([
      reply('{"type":"heal"}', { promptTokens: 7, completionTokens: 3 }),
    ]);

    const record = await attacker(client).decideAsync(healthySnapshot());

    expect(record.usage.totalTokens).toBe(10);
  });

  it('reports zero usage when the endpoint omits it', async () => {
    const { client } = fakeClient([reply('{"type":"heal"}')]);

    const record = await attacker(client).decideAsync(healthySnapshot());

    expect(record.usage).toEqual(ZERO_USAGE);
  });
});

describe('llm attacker: fallback', () => {
  it('falls back when the reply is not JSON', async () => {
    const { client } = fakeClient([reply('I think you should kill node 1.')]);
    const warn = vi.fn();

    const record = await attacker(client, { onWarning: warn }).decideAsync(healthySnapshot());

    expect(record.source).toBe('fallback');
    expect(record.fallbackReason).toBe('reply is not valid JSON');
    expect(record.rawContent).toBe('I think you should kill node 1.');
    expect(warn).toHaveBeenCalledWith('reply is not valid JSON');
  });

  it('falls back when the reply is valid JSON but an unknown action', async () => {
    const { client } = fakeClient([reply('{"type":"nuke"}')]);

    const record = await attacker(client).decideAsync(healthySnapshot());

    expect(record.source).toBe('fallback');
    expect(record.fallbackReason).toBe('unknown action type nuke');
  });

  it('falls back when the action is invalid for the current snapshot', async () => {
    const { client } = fakeClient([reply('{"type":"kill_node","node":0}')]);

    const record = await attacker(client).decideAsync(degradedSnapshot());

    expect(record.source).toBe('fallback');
    expect(record.fallbackReason).toBe('node is already down');
  });

  it('falls back when the request throws, without leaking the key', async () => {
    const { client } = fakeClient([new Error('network unreachable')]);
    const warn = vi.fn();

    const record = await attacker(client, { onWarning: warn }).decideAsync(healthySnapshot());

    expect(record.source).toBe('fallback');
    expect(record.fallbackReason).toContain('request failed');
    expect(record.fallbackReason).not.toContain('test-key-not-real');
    expect(warn).toHaveBeenCalled();
  });

  it('still records the token usage of a rejected reply', async () => {
    const { client } = fakeClient([
      reply('not json', { promptTokens: 50, completionTokens: 5, totalTokens: 55 }),
    ]);

    const record = await attacker(client).decideAsync(healthySnapshot());

    expect(record.source).toBe('fallback');
    expect(record.usage).toEqual({ promptTokens: 50, completionTokens: 5, totalTokens: 55 });
  });

  it('records zero usage when no call was made', async () => {
    const { client } = fakeClient([reply('{"type":"heal"}')]);
    const instance = attacker(client, { url: '' });

    const record = await instance.decideAsync(healthySnapshot());

    expect(record.source).toBe('fallback');
    expect(record.usage).toEqual(ZERO_USAGE);
  });

  it('falls back without calling the client when configuration is missing', async () => {
    const { client, requests } = fakeClient([reply('{"type":"heal"}')]);
    const warn = vi.fn();

    const record = await attacker(client, { model: '', onWarning: warn }).decideAsync(
      healthySnapshot(),
    );

    expect(record.source).toBe('fallback');
    expect(record.fallbackReason).toContain(LLM_ENV.model);
    expect(requests).toHaveLength(0);
  });

  it('falls back to a decision the random attacker would make', async () => {
    const { client } = fakeClient([reply('garbage')]);
    const instance = attacker(client, { seed: 5 });

    const record = await instance.decideAsync(healthySnapshot());

    expect(record.source).toBe('fallback');
    expect(record.decision).toBeDefined();
    expect(typeof record.decision.type).toBe('string');
  });
});

describe('llm attacker: configuration', () => {
  it('reads url, model and key from the environment', async () => {
    const saved = {
      url: process.env[LLM_ENV.url],
      model: process.env[LLM_ENV.model],
      key: process.env[LLM_ENV.key],
    };
    process.env[LLM_ENV.url] = 'https://env.invalid/v1';
    process.env[LLM_ENV.model] = 'env-model';
    process.env[LLM_ENV.key] = 'env-key';

    try {
      const { client, requests } = fakeClient([reply('{"type":"heal"}')]);
      const instance = new LlmAttacker({ client, seed: 1 });

      const record = await instance.decideAsync(healthySnapshot());

      expect(record.source).toBe('llm');
      expect(requests[0]!.model).toBe('env-model');
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        const key = LLM_ENV[name as keyof typeof LLM_ENV];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('never puts the key in a record or a warning', async () => {
    const { client } = fakeClient([new Error('boom')]);
    const warn = vi.fn();

    const instance = attacker(client, { onWarning: warn });
    await instance.decideAsync(healthySnapshot());

    const serialised = JSON.stringify(instance.usageLog());
    expect(serialised).not.toContain('test-key-not-real');
    for (const call of warn.mock.calls) {
      expect(String(call[0])).not.toContain('test-key-not-real');
    }
  });
});

describe('llm attacker: synchronous decide', () => {
  it('returns the decision prepared for the same snapshot', async () => {
    const { client } = fakeClient([reply('{"type":"kill_node","node":2}')]);
    const instance = attacker(client);
    const snapshot = healthySnapshot();

    await instance.decideAsync(snapshot);
    const decision = instance.decide(snapshot);

    expect(decision).toEqual({ type: 'kill_node', node: 2 });
  });

  it('falls back when no decision was prepared', () => {
    const { client } = fakeClient([reply('{"type":"heal"}')]);
    const instance = attacker(client);

    const decision = instance.decide(healthySnapshot());

    expect(decision).toBeDefined();
    expect(instance.usageLog()).toHaveLength(0);
  });

  it('falls back when the prepared decision is for a different tick', async () => {
    const { client } = fakeClient([reply('{"type":"kill_node","node":2}')]);
    const instance = attacker(client);

    await instance.decideAsync(healthySnapshot({ tick: 10 }));
    const decision = instance.decide(healthySnapshot({ tick: 11 }));

    expect(decision).not.toEqual({ type: 'kill_node', node: 2 });
  });
});

describe('createFetchClient', () => {
  it('posts the request with a bearer token and maps the response', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: '{"type":"heal"}' } }],
          usage: { prompt_tokens: 11, completion_tokens: 2, total_tokens: 13 },
        }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const client = createFetchClient({
      url: 'https://example.invalid/v1/chat/completions',
      apiKey: 'secret-value',
      fetchImpl: fakeFetch,
    });

    const response = await client.complete({
      model: 'm',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0,
      response_format: { type: 'json_object' },
    });

    expect(response.content).toBe('{"type":"heal"}');
    expect(response.usage).toEqual({ promptTokens: 11, completionTokens: 2, totalTokens: 13 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://example.invalid/v1/chat/completions');
    expect(calls[0]!.init.method).toBe('POST');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer secret-value');
  });

  it('throws on a non-OK response without including the key', async () => {
    const fakeFetch = (async () =>
      ({ ok: false, status: 503 }) as unknown as Response) as unknown as typeof fetch;

    const client = createFetchClient({
      url: 'https://example.invalid/v1',
      apiKey: 'secret-value',
      fetchImpl: fakeFetch,
    });

    await expect(
      client.complete({
        model: 'm',
        messages: [],
        temperature: 0,
        response_format: { type: 'json_object' },
      }),
    ).rejects.toThrow(/HTTP 503/);
    await expect(
      client.complete({
        model: 'm',
        messages: [],
        temperature: 0,
        response_format: { type: 'json_object' },
      }),
    ).rejects.not.toThrow(/secret-value/);
  });
});
