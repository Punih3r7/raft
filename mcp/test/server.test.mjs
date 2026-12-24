/**
 * Spawns the stdio MCP server as a child process and drives it over
 * newline-delimited JSON-RPC, exactly as an MCP client would.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';

const SERVER_PATH = fileURLToPath(new URL('../server.mjs', import.meta.url));

/** One spawned server plus a line-oriented request/response client. */
class TestClient {
  constructor(seed) {
    this.child = spawn(
      process.execPath,
      ['--import', './register.mjs', SERVER_PATH],
      {
        cwd: fileURLToPath(new URL('..', import.meta.url)),
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, RAFT_SEED: String(seed) },
      },
    );

    this.buffer = '';
    this.stdoutLines = [];
    this.stderr = '';
    this.pending = [];
    this.nextId = 1;
    this.parseErrors = [];

    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => this.onStdout(chunk));
    this.child.stderr.on('data', (chunk) => {
      this.stderr += chunk;
    });
    this.child.on('exit', (code) => {
      this.exitCode = code;
    });
  }

  onStdout(chunk) {
    this.buffer += chunk;
    let newline = this.buffer.indexOf('\n');
    while (newline !== -1) {
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      this.stdoutLines.push(line);
      if (line.trim().length > 0) {
        let message;
        try {
          message = JSON.parse(line);
        } catch (error) {
          this.parseErrors.push(`${line} :: ${String(error)}`);
          message = null;
        }
        const waiter = this.pending.shift();
        if (waiter && message) waiter.resolve(message);
      }
      newline = this.buffer.indexOf('\n');
    }
  }

  /** Sends a request and resolves with the matching response object. */
  request(method, params) {
    const id = this.nextId++;
    const payload = { jsonrpc: '2.0', id, method };
    if (params !== undefined) payload.params = params;

    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`no response to ${method}; stderr: ${this.stderr}`)),
        15_000,
      );
      this.pending.push({
        resolve: (message) => {
          clearTimeout(timer);
          resolve(message);
        },
      });
    });

    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
    return promise;
  }

  /** Writes a raw line, for malformed-input tests. */
  writeRaw(line) {
    this.child.stdin.write(`${line}\n`);
  }

  /** Waits until `count` stdout lines have been received. */
  async waitForLines(count) {
    const deadline = Date.now() + 10_000;
    while (this.stdoutLines.length < count && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(
      this.stdoutLines.length >= count,
      `expected ${count} stdout lines, got ${this.stdoutLines.length}`,
    );
    return this.stdoutLines;
  }

  async call(name, args = {}) {
    const response = await this.request('tools/call', { name, arguments: args });
    return { response, payload: JSON.parse(response.result.content[0].text) };
  }

  async close() {
    this.child.stdin.end();
    await once(this.child, 'exit');
  }
}

describe('mcp stdio server', () => {
  let client;

  before(() => {
    client = new TestClient(1);
  });

  after(async () => {
    if (client) await client.close();
  });

  it('answers initialize with protocol version, capabilities and server info', async () => {
    const response = await client.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test-client', version: '0.0.0' },
    });

    assert.equal(response.jsonrpc, '2.0');
    assert.equal(response.id, 1);
    assert.equal(response.result.protocolVersion, '2024-11-05');
    assert.ok(response.result.capabilities.tools, 'advertises the tools capability');
    assert.equal(response.result.serverInfo.name, 'raft-chaos-arena');
    assert.equal(typeof response.result.serverInfo.version, 'string');
  });

  it('lists every chaos action plus tick as a tool', async () => {
    const response = await client.request('tools/list');
    const tools = response.result.tools;
    const names = tools.map((tool) => tool.name).sort();

    assert.deepEqual(names, [
      'client_write',
      'get_state',
      'heal',
      'kill_node',
      'partition',
      'revive_node',
      'set_drop_rate',
      'tick',
    ]);

    for (const tool of tools) {
      assert.equal(typeof tool.description, 'string');
      assert.ok(tool.description.length > 0, `${tool.name} has a description`);
      assert.equal(tool.inputSchema.type, 'object');
    }
  });

  it('returns the initial cluster state from get_state', async () => {
    const { response, payload } = await client.call('get_state');

    assert.equal(response.result.isError, false);
    assert.equal(payload.ok, true);
    assert.equal(payload.type, 'get_state');
    assert.equal(payload.state.tick, 0);
    assert.equal(payload.state.leader, null);
    assert.equal(payload.state.nodes).toHaveLength(5);
    for (const node of payload.state.nodes) {
      assert.equal(node.role, 'follower');
      assert.equal(node.term, 0);
      assert.equal(node.commitIndex, 0);
      assert.equal(node.logLength, 0);
      assert.equal(node.alive, true);
    }
  });

  it('advances the simulation with tick and elects a leader', async () => {
    const { payload } = await client.call('tick', { ticks: 60 });

    assert.equal(payload.ok, true);
    assert.equal(payload.type, 'tick');
    assert.equal(payload.ticks, 60);
    assert.equal(payload.state.tick, 60);
    assert.notEqual(payload.state.leader, null);
  });

  it('kills and revives a node', async () => {
    const killed = await client.call('kill_node', { node: 2 });
    assert.equal(killed.payload.ok, true);
    assert.equal(killed.payload.node, 2);

    const afterKill = await client.call('get_state');
    assert.equal(afterKill.payload.state.nodes[2].alive, false);

    const revived = await client.call('revive_node', { node: 2 });
    assert.equal(revived.payload.ok, true);

    const afterRevive = await client.call('get_state');
    assert.equal(afterRevive.payload.state.nodes[2].alive, true);
  });

  it('partitions the cluster and heals it', async () => {
    const partitioned = await client.call('partition', { groups: [[0, 1], [2, 3, 4]] });
    assert.equal(partitioned.payload.ok, true);
    assert.deepEqual(partitioned.payload.groups, [[0, 1], [2, 3, 4]]);

    const afterPartition = await client.call('get_state');
    assert.equal(afterPartition.payload.state.blockedLinks, 6);

    const healed = await client.call('heal');
    assert.equal(healed.payload.ok, true);

    const afterHeal = await client.call('get_state');
    assert.equal(afterHeal.payload.state.blockedLinks, 0);
  });

  it('sets the drop rate', async () => {
    const { payload } = await client.call('set_drop_rate', { dropRate: 0.25 });
    assert.equal(payload.ok, true);
    assert.equal(payload.dropRate, 0.25);

    const state = await client.call('get_state');
    assert.equal(state.payload.state.dropRate, 0.25);
  });

  it('writes a client command to the leader', async () => {
    const before = await client.call('get_state');
    const leader = before.payload.state.leader;
    assert.notEqual(leader, null);

    const { payload } = await client.call('client_write', { key: 'a', value: 1 });
    assert.equal(payload.ok, true);
    assert.equal(payload.leader, leader);

    const after = await client.call('tick', { ticks: 30 });
    assert.ok(after.payload.state.nodes[leader].logLength >= 1);
  });

  it('reports a failed action as a tool error, not a JSON-RPC error', async () => {
    const { response, payload } = await client.call('kill_node', { node: 9 });

    assert.equal(response.error, undefined, 'no JSON-RPC error object');
    assert.equal(response.result.isError, true);
    assert.equal(payload.ok, false);
    assert.match(payload.error, /unknown node/);
  });

  it('rejects an unknown tool and an unknown method', async () => {
    const unknownTool = await client.request('tools/call', {
      name: 'launch_missiles',
      arguments: {},
    });
    assert.equal(unknownTool.error.code, -32602);
    assert.match(unknownTool.error.message, /unknown tool/);

    const unknownMethod = await client.request('does/not/exist');
    assert.equal(unknownMethod.error.code, -32601);
    assert.match(unknownMethod.error.message, /method not found/);
  });

  it('rejects a tick count that is not a positive integer', async () => {
    const zero = await client.request('tools/call', { name: 'tick', arguments: { ticks: 0 } });
    assert.equal(zero.error.code, -32602);

    const fractional = await client.request('tools/call', {
      name: 'tick',
      arguments: { ticks: 1.5 },
    });
    assert.equal(fractional.error.code, -32602);
  });

  it('answers a malformed line with a JSON-RPC parse error', async () => {
    const before = client.stdoutLines.length;
    client.writeRaw('{not json');
    const lines = await client.waitForLines(before + 1);
    const response = JSON.parse(lines[lines.length - 1]);

    assert.equal(response.jsonrpc, '2.0');
    assert.equal(response.id, null);
    assert.equal(response.error.code, -32700);
  });

  it('does not answer a notification', async () => {
    const before = client.stdoutLines.length;
    client.child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`,
    );
    await new Promise((resolve) => setTimeout(resolve, 150));

    assert.equal(client.stdoutLines.length, before, 'no response to a notification');
  });

  it('keeps one cluster across calls for the whole process', async () => {
    const first = await client.call('get_state');
    const second = await client.call('get_state');

    assert.equal(second.payload.state.tick, first.payload.state.tick);
    assert.deepEqual(second.payload.state.nodes, first.payload.state.nodes);
  });

  it('writes only JSON to stdout and logs to stderr', async () => {
    assert.deepEqual(client.parseErrors, [], 'every stdout line parsed as JSON');
    for (const line of client.stdoutLines) {
      assert.doesNotThrow(() => JSON.parse(line), `stdout line is JSON: ${line}`);
    }
    assert.match(client.stderr, /raft-chaos-mcp/, 'logs went to stderr');
  });

  it('exits cleanly when stdin closes', async () => {
    const closing = new TestClient(2);
    await closing.request('initialize', {});
    await closing.close();

    assert.equal(closing.exitCode, 0);
  });
});

describe('mcp server determinism', () => {
  it('gives the same state for the same seed and the same calls', async () => {
    const scenario = async () => {
      const c = new TestClient(7);
      await c.request('initialize', {});
      await c.call('tick', { ticks: 60 });
      await c.call('kill_node', { node: 0 });
      await c.call('tick', { ticks: 40 });
      const { payload } = await c.call('get_state');
      await c.close();
      return payload.state;
    };

    assert.deepEqual(await scenario(), await scenario());
  });
});
