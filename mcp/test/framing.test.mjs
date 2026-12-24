/**
 * Framing tests: the server must accept both `Content-Length` header frames
 * (what Puku's own MCP client writes, with no trailing newline) and
 * newline-delimited JSON, and answer each request in the framing it arrived in.
 *
 * These drive the real server over a pipe and read raw stdout bytes, because a
 * line-oriented client cannot observe which framing the server chose.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const SERVER_PATH = fileURLToPath(new URL('../server.mjs', import.meta.url));

/** A spawned server that reads and writes raw bytes, with no framing assumed. */
class RawClient {
  constructor(seed = 1, serverArgs = []) {
    this.child = spawn(process.execPath, [SERVER_PATH, ...serverArgs], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, RAFT_SEED: String(seed) },
    });
    this.stdout = '';
    this.stderr = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => (this.stdout += chunk));
    this.child.stderr.on('data', (chunk) => (this.stderr += chunk));
  }

  write(chunk) {
    this.child.stdin.write(chunk);
  }

  /** Polls stdout until it contains `count` complete frames. */
  async waitForFrames(count) {
    const deadline = Date.now() + 10_000;
    while (readFrames(this.stdout).length < count && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const frames = readFrames(this.stdout);
    assert.ok(frames.length >= count, `expected ${count} frames, got ${frames.length}`);
    return frames;
  }

  async close() {
    this.child.stdin.end();
    await once(this.child, 'exit');
  }
}

/** `Content-Length: N\r\n\r\n` plus exactly N bytes, with no trailing newline. */
function headerFrame(payload) {
  const json = JSON.stringify(payload);
  return Buffer.concat([
    Buffer.from(`Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n`, 'latin1'),
    Buffer.from(json, 'utf8'),
  ]);
}

function lineFrame(payload) {
  return Buffer.from(`${JSON.stringify(payload)}\n`, 'utf8');
}

/**
 * Reads every complete frame in `text`, in order, whichever framing each one
 * uses. Written independently of the server's own reader so the tests check
 * the server rather than restate its logic.
 */
function readFrames(text) {
  const frames = [];
  let rest = text;
  for (;;) {
    if (/^[\w-]+\s*:/.test(rest)) {
      const terminator = rest.indexOf('\r\n\r\n');
      if (terminator === -1) break;
      const match = /^content-length:\s*(\d+)\s*$/im.exec(rest.slice(0, terminator));
      assert.ok(match, `header frame declares a length: ${rest.slice(0, terminator)}`);
      const length = Number(match[1]);
      const start = terminator + 4;
      if (rest.length < start + length) break;
      frames.push({ framing: 'header', body: rest.slice(start, start + length) });
      rest = rest.slice(start + length);
      continue;
    }

    const newline = rest.indexOf('\n');
    if (newline === -1) break;
    const line = rest.slice(0, newline).replace(/\r$/, '');
    rest = rest.slice(newline + 1);
    if (line.trim().length > 0) frames.push({ framing: 'line', body: line });
  }
  return frames;
}
    const terminator = rest.indexOf('\r\n\r\n');
    if (terminator === -1) break;
    const match = /^content-length:\s*(\d+)\s*$/im.exec(rest.slice(0, terminator));
    assert.ok(match, `header frame declares a length: ${rest.slice(0, terminator)}`);
    const length = Number(match[1]);
    const start = terminator + 4;
    if (rest.length < start + length) break;
    frames.push(rest.slice(start, start + length));
    rest = rest.slice(start + length);
  }
  return frames;
}

describe('Content-Length framing', () => {
  it('answers initialize sent as a header frame, in the same framing', async () => {
    const client = new RawClient();
    client.write(headerFrame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }));

    const frames = await client.waitForFrames(1, readHeaderFrames);
    await client.close();

    assert.match(client.stdout, /^Content-Length: \d+\r\n\r\n/, 'reply is header-framed');
    const response = JSON.parse(frames[0]);
    assert.equal(response.id, 1);
    assert.equal(response.result.serverInfo.name, 'raft-chaos-arena');
    assert.equal(response.result.protocolVersion, '2024-11-05');
  });

  it('runs a tool call sent as a header frame', async () => {
    const client = new RawClient();
    client.write(headerFrame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }));
    await client.waitForFrames(1, readHeaderFrames);

    client.write(
      headerFrame({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'tick', arguments: { ticks: 60 } },
      }),
    );
    const frames = await client.waitForFrames(2, readHeaderFrames);
    await client.close();

    const payload = JSON.parse(JSON.parse(frames[1]).result.content[0].text);
    assert.equal(payload.ok, true);
    assert.equal(payload.state.tick, 60);
    assert.notEqual(payload.state.leader, null, 'a leader was elected');
  });

  it('reassembles a body split across several chunks', async () => {
    const client = new RawClient();
    const frame = headerFrame({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'get_state', arguments: {} },
    });

    // Split inside the header, at the blank line, and twice inside the body.
    const cuts = [10, frame.indexOf('\r\n\r\n') + 2, frame.length - 20, frame.length - 7];
    let previous = 0;
    for (const cut of [...cuts, frame.length]) {
      client.write(frame.subarray(previous, cut));
      previous = cut;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    const frames = await client.waitForFrames(1, readHeaderFrames);
    await client.close();

    const response = JSON.parse(frames[0]);
    assert.equal(response.id, 7, 'the split body was reassembled whole');
    assert.equal(JSON.parse(response.result.content[0].text).type, 'get_state');
  });

  it('answers two header frames that arrive in one chunk', async () => {
    const client = new RawClient();
    client.write(
      Buffer.concat([
        headerFrame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
        headerFrame({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      ]),
    );

    const frames = await client.waitForFrames(2, readHeaderFrames);
    await client.close();

    assert.equal(JSON.parse(frames[0]).id, 1);
    const list = JSON.parse(frames[1]);
    assert.equal(list.id, 2);
    assert.equal(list.result.tools.length, 8);
  });

  it('counts bytes, not characters, for a multi-byte body', async () => {
    const client = new RawClient();
    client.write(
      headerFrame({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'client_write', arguments: { key: 'kéy→', value: 1 } },
      }),
    );
    await client.waitForFrames(1, readHeaderFrames);
    client.write(headerFrame({ jsonrpc: '2.0', id: 4, method: 'tools/list' }));

    const frames = await client.waitForFrames(2, readHeaderFrames);
    await client.close();

    assert.equal(JSON.parse(frames[1]).id, 4, 'the frame after a multi-byte body is intact');
  });

  it('does not answer a header-framed notification', async () => {
    const client = new RawClient();
    client.write(headerFrame({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    await new Promise((resolve) => setTimeout(resolve, 200));

    assert.equal(client.stdout, '', 'no reply to a notification');
    await client.close();
  });

  it('reports a malformed header-framed body as a parse error in the same framing', async () => {
    const client = new RawClient();
    const body = '{not json';
    client.write(
      Buffer.concat([
        Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'latin1'),
        Buffer.from(body, 'utf8'),
      ]),
    );

    const frames = await client.waitForFrames(1, readHeaderFrames);
    await client.close();

    const response = JSON.parse(frames[0]);
    assert.equal(response.error.code, -32700);
    assert.equal(response.id, null);
  });
});

describe('newline framing alongside header framing', () => {
  /** Reads complete newline-terminated lines from `text`. */
  function readLines(text) {
    const lines = [];
    let rest = text;
    for (;;) {
      const newline = rest.indexOf('\n');
      if (newline === -1) break;
      lines.push(rest.slice(0, newline));
      rest = rest.slice(newline + 1);
    }
    return lines;
  }

  it('still answers a newline-delimited request with a newline-delimited reply', async () => {
    const client = new RawClient();
    client.write(lineFrame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }));

    const lines = await client.waitForFrames(1, readLines);
    await client.close();

    assert.doesNotMatch(client.stdout, /Content-Length/, 'reply is not header-framed');
    const response = JSON.parse(lines[0]);
    assert.equal(response.id, 1);
    assert.equal(response.result.serverInfo.name, 'raft-chaos-arena');
  });

  it('answers two newline-delimited requests that arrive in one chunk', async () => {
    const client = new RawClient();
    client.write(
      Buffer.concat([
        lineFrame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
        lineFrame({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      ]),
    );

    const lines = await client.waitForFrames(2, readLines);
    await client.close();

    assert.equal(JSON.parse(lines[0]).id, 1);
    assert.equal(JSON.parse(lines[1]).id, 2);
  });

  it('replies in each framing when the two are mixed on one connection', async () => {
    const client = new RawClient();
    client.write(headerFrame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }));
    await client.waitForFrames(1, readHeaderFrames);

    client.write(lineFrame({ jsonrpc: '2.0', id: 2, method: 'tools/list' }));
    const lines = await client.waitForFrames(1, readLines);
    assert.equal(JSON.parse(lines[0]).id, 2, 'the line request got a line reply');

    client.write(headerFrame({ jsonrpc: '2.0', id: 3, method: 'ping' }));
    const frames = await client.waitForFrames(2, readHeaderFrames);
    await client.close();

    assert.equal(JSON.parse(frames[1]).id, 3, 'the header request got a header reply');
  });

  it('keeps stdout free of anything but frames', async () => {
    const client = new RawClient();
    client.write(headerFrame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }));
    await client.waitForFrames(1, readHeaderFrames);
    client.write(lineFrame({ jsonrpc: '2.0', id: 2, method: 'tools/list' }));
    await client.waitForFrames(1, readLines);
    await client.close();

    // Every byte of stdout is either a header block or a JSON line.
    const stripped = client.stdout.replace(/Content-Length: \d+\r\n\r\n/g, '');
    for (const line of stripped.split('\n')) {
      if (line.length === 0) continue;
      assert.doesNotThrow(() => JSON.parse(line), `stdout is JSON: ${line}`);
    }
    assert.match(client.stderr, /raft-chaos-mcp/, 'logs went to stderr');
  });
});

describe('FrameReader unit behaviour', () => {
  it('needs more bytes for a partial header frame and completes it later', async () => {
    const { FrameReader } = await import('../server.mjs');
    const reader = new FrameReader();
    const frame = headerFrame({ jsonrpc: '2.0', id: 1, method: 'ping' });

    assert.deepEqual(reader.push(frame.subarray(0, 12)), [], 'no message from a partial frame');
    const messages = reader.push(frame.subarray(12));

    assert.equal(messages.length, 1);
    assert.equal(messages[0].framing, 'header');
    assert.equal(JSON.parse(messages[0].body).id, 1);
  });

  it('reads a header frame whose Content-Length arrives after another header', async () => {
    const { FrameReader } = await import('../server.mjs');
    const reader = new FrameReader();
    const body = JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ping' });
    const frame = Buffer.from(
      `Content-Type: application/vscode-jsonrpc; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
      'utf8',
    );

    const messages = reader.push(frame);
    assert.equal(messages.length, 1);
    assert.equal(JSON.parse(messages[0].body).id, 9);
  });

  it('reports a header block with no Content-Length instead of stalling', async () => {
    const { FrameReader } = await import('../server.mjs');
    const reader = new FrameReader();

    const messages = reader.push(Buffer.from('X-Nonsense: 1\r\n\r\n{}', 'utf8'));
    assert.equal(messages.length, 1);
    assert.match(messages[0].error, /Content-Length/);
  });

  it('encodes each framing back to bytes', async () => {
    const { encodeFrame } = await import('../server.mjs');
    const payload = { jsonrpc: '2.0', id: 1, result: {} };

    assert.equal(encodeFrame(payload, 'line').toString('utf8'), `${JSON.stringify(payload)}\n`);
    assert.equal(
      encodeFrame(payload, 'header').toString('utf8'),
      `Content-Length: ${Buffer.byteLength(JSON.stringify(payload))}\r\n\r\n${JSON.stringify(payload)}`,
    );
  });
});
