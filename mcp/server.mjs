/**
 * Stdio MCP server for the Raft Chaos Arena.
 *
 * Speaks JSON-RPC 2.0 over stdin and stdout in either of the two framings an
 * MCP client may use: a `Content-Length` header block followed by exactly that
 * many bytes (what Puku's own client writes, with no trailing newline), or one
 * JSON object per newline-terminated line. Each response is written in the
 * framing its request arrived in, and a client may mix the two. One headless
 * `Cluster` lives for the lifetime of the process, so tools mutate shared
 * state. Nothing except JSON-RPC frames is ever written to stdout; every log
 * line goes to stderr.
 *
 * No third-party dependencies: the engine is compiled to plain JavaScript
 * under `vendor/engine` by `npm run build`, and Node built-ins do the rest.
 *
 * Start it with `node mcp/server.mjs`. An optional argument enables exactly one
 * planted bug for the lifetime of the process:
 *
 *   node mcp/server.mjs --bug=skipLogUpToDateCheck
 *   node mcp/server.mjs --bug commitOldTermEntries
 *
 * With no argument both bugs stay off, which is the normal case.
 */

import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

// The compiled engine keeps extensionless relative imports, which Node's ESM
// loader does not resolve. Registering the hook here means the server runs as a
// bare `node server.mjs`, with no `--import` flag needed.
register('./loader.mjs', import.meta.url);

const { applyAction } = await import('./vendor/engine/chaos.js');
const { Cluster } = await import('./vendor/engine/cluster.js');
const { DEFAULT_CONFIG, NO_BUGS } = await import('./vendor/engine/config.js');

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_NAME = 'raft-chaos-arena';
const SERVER_VERSION = '0.1.0';

/** Ticks a single `tick` call may advance, so a bad argument cannot hang us. */
const MAX_TICKS_PER_CALL = 100_000;

/** The planted bugs the engine knows about, in `EngineConfig.bugs`. */
const PLANTED_BUGS = Object.keys(NO_BUGS);

/** Longest header block accepted before the stream is treated as broken. */
const MAX_HEADER_BYTES = 8192;

/**
 * Splits a byte stream into JSON-RPC messages, accepting both framings an MCP
 * client may use:
 *
 * - `Content-Length: N\r\n\r\n` followed by exactly N bytes of body. Puku's own
 *   client writes this with no trailing newline.
 * - One JSON object per newline-terminated line.
 *
 * The framing is decided per message from what the next bytes look like, so a
 * client may mix the two. Bytes are counted, not characters, because
 * `Content-Length` is a byte count and a body may contain multi-byte UTF-8.
 */
export class FrameReader {
  constructor() {
    this.buffer = Buffer.alloc(0);
  }

  /** Adds a chunk and returns every message that is now complete. */
  push(chunk) {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);

    const messages = [];
    for (;;) {
      const next = this.startsWithHeader() ? this.readHeaderFrame() : this.readLineFrame();
      if (next === null) break;
      messages.push(next);
    }
    return messages;
  }

  /** True when the next bytes look like a `Content-Length` header block. */
  startsWithHeader() {
    // A header frame starts with a header name and a colon. Deciding on the
    // first line rather than on the literal prefix "content-length:" also
    // covers a chunk that splits inside the header name, and a block that
    // carries other headers before Content-Length. A JSON body never looks
    // like this: it starts with `{` or `[`.
    const newline = this.buffer.indexOf(0x0a);
    const firstLine = this.buffer
      .subarray(0, newline === -1 ? this.buffer.length : newline)
      .toString('latin1');
    return /^[\w-]+\s*:/.test(firstLine);
  }

  /** Reads one header-framed message, or null when more bytes are needed. */
  readHeaderFrame() {
    const terminator = this.buffer.indexOf('\r\n\r\n');
    if (terminator === -1) {
      // A header block that never terminates would stall the stream forever.
      if (this.buffer.length <= MAX_HEADER_BYTES) return null;
      const text = this.buffer.toString('utf8');
      this.buffer = Buffer.alloc(0);
      return { framing: 'header', error: `header block too long: ${text.slice(0, 60)}` };
    }

    const headerText = this.buffer.subarray(0, terminator).toString('latin1');
    const bodyStart = terminator + 4;
    const match = /^content-length:\s*(\d+)\s*$/im.exec(headerText);

    if (!match) {
      this.buffer = this.buffer.subarray(bodyStart);
      return {
        framing: 'header',
        error: `no usable Content-Length header: ${headerText.trim().slice(0, 120)}`,
      };
    }

    const length = Number(match[1]);
    if (this.buffer.length < bodyStart + length) return null;

    const body = this.buffer.subarray(bodyStart, bodyStart + length).toString('utf8');
    this.buffer = this.buffer.subarray(bodyStart + length);
    return { framing: 'header', body };
  }

  /** Reads one newline-terminated message, or null when more bytes are needed. */
  readLineFrame() {
    const newline = this.buffer.indexOf(0x0a);
    if (newline === -1) return null;

    const line = this.buffer.subarray(0, newline).toString('utf8').replace(/\r$/, '');
    this.buffer = this.buffer.subarray(newline + 1);
    if (line.trim().length === 0) return { framing: 'line', skip: true };
    return { framing: 'line', body: line };
  }
}

/** Serializes one response in the framing the request arrived in. */
export function encodeFrame(payload, framing) {
  const json = JSON.stringify(payload);
  if (framing === 'header') {
    return Buffer.concat([
      Buffer.from(`Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n`, 'latin1'),
      Buffer.from(json, 'utf8'),
    ]);
  }
  return Buffer.from(`${json}\n`, 'utf8');
}

/**
 * Reads the optional `--bug` argument. Returns the bug name, or null when no
 * argument was given. Throws on an unknown name or on more than one, so a typo
 * fails loudly instead of silently running a clean cluster.
 */
export function parseBugArgument(argv) {
  const values = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--bug') values.push(argv[i + 1]);
    else if (arg.startsWith('--bug=')) values.push(arg.slice('--bug='.length));
  }

  if (values.length === 0) return null;
  if (values.length > 1) {
    throw new Error(`--bug may be given once, got ${values.length} values`);
  }

  const bug = values[0];
  if (typeof bug !== 'string' || !PLANTED_BUGS.includes(bug)) {
    throw new Error(
      `unknown planted bug ${JSON.stringify(bug ?? null)}; expected one of ${PLANTED_BUGS.join(', ')}`,
    );
  }
  return bug;
}

/** Engine config for a run: the default with at most one planted bug enabled. */
export function configForBug(bug) {
  if (bug === null) return { ...DEFAULT_CONFIG, bugs: { ...NO_BUGS } };
  return { ...DEFAULT_CONFIG, bugs: { ...NO_BUGS, [bug]: true } };
}

function log(...parts) {
  process.stderr.write(`[raft-chaos-mcp] ${parts.join(' ')}\n`);
}

/** JSON-RPC error codes used by this server. */
const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

const NODE_SCHEMA = {
  type: 'integer',
  minimum: 0,
  maximum: 4,
  description: 'Cluster node id, 0 to 4.',
};

/** Tool definitions, in the order they appear in tools/list. */
const TOOLS = [
  {
    name: 'kill_node',
    description: 'Stop a node. Its term, vote and log are preserved for a later revive.',
    inputSchema: {
      type: 'object',
      properties: { node: NODE_SCHEMA },
      required: ['node'],
      additionalProperties: false,
    },
  },
  {
    name: 'revive_node',
    description: 'Bring a crashed node back as a follower, keeping its durable state.',
    inputSchema: {
      type: 'object',
      properties: { node: NODE_SCHEMA },
      required: ['node'],
      additionalProperties: false,
    },
  },
  {
    name: 'partition',
    description:
      'Cut traffic between node groups. Every node must appear in exactly one group; groups need not cover all nodes.',
    inputSchema: {
      type: 'object',
      properties: {
        groups: {
          type: 'array',
          minItems: 2,
          items: { type: 'array', minItems: 1, items: NODE_SCHEMA },
          description: 'Two or more groups of node ids.',
        },
      },
      required: ['groups'],
      additionalProperties: false,
    },
  },
  {
    name: 'heal',
    description: 'Remove every partition and restore full connectivity.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'set_drop_rate',
    description: 'Set the probability that a newly sent message is dropped.',
    inputSchema: {
      type: 'object',
      properties: {
        dropRate: { type: 'number', minimum: 0, maximum: 1 },
      },
      required: ['dropRate'],
      additionalProperties: false,
    },
  },
  {
    name: 'client_write',
    description: 'Send a set command to the current leader. Fails when there is no leader.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', minLength: 1 },
        value: { type: 'number' },
      },
      required: ['key', 'value'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_state',
    description:
      'Return roles, terms, commit indexes, log lengths and the current leader as plain JSON.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'tick',
    description: 'Advance the simulation by a number of ticks and return the new state.',
    inputSchema: {
      type: 'object',
      properties: {
        ticks: {
          type: 'integer',
          minimum: 1,
          maximum: MAX_TICKS_PER_CALL,
          description: 'How many ticks to advance. Defaults to 1.',
        },
      },
      additionalProperties: false,
    },
  },
];

const TOOL_NAMES = new Set(TOOLS.map((tool) => tool.name));

class Server {
  constructor(options = {}) {
    this.plantedBug = options.bug ?? null;
    this.cluster = new Cluster({
      seed: options.seed ?? 1,
      config: configForBug(this.plantedBug),
    });
  }

  /** Dispatches one JSON-RPC request and returns the response object. */
  handle(request) {
    const { id, method, params } = request;

    // Notifications carry no id and expect no response.
    if (id === undefined || id === null) {
      if (method === 'notifications/initialized') {
        log('client initialized');
        return null;
      }
      log(`ignoring notification ${String(method)}`);
      return null;
    }

    switch (method) {
      case 'initialize':
        return this.result(id, {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        });

      case 'tools/list':
        return this.result(id, { tools: TOOLS });

      case 'tools/call':
        return this.callTool(id, params);

      case 'ping':
        return this.result(id, {});

      default:
        return this.error(id, METHOD_NOT_FOUND, `method not found: ${String(method)}`);
    }
  }

  callTool(id, params) {
    if (!params || typeof params !== 'object') {
      return this.error(id, INVALID_PARAMS, 'tools/call needs a params object');
    }
    const name = params.name;
    if (typeof name !== 'string' || !TOOL_NAMES.has(name)) {
      return this.error(id, INVALID_PARAMS, `unknown tool: ${String(name)}`);
    }

    const args = params.arguments ?? {};

    try {
      if (name === 'tick') {
        const ticks = args.ticks ?? 1;
        if (!Number.isInteger(ticks) || ticks < 1 || ticks > MAX_TICKS_PER_CALL) {
          return this.error(
            id,
            INVALID_PARAMS,
            `ticks must be an integer between 1 and ${MAX_TICKS_PER_CALL}`,
          );
        }
        this.cluster.tickFor(ticks);
        const state = applyAction(this.cluster, { type: 'get_state' });
        return this.toolResult(id, { ok: true, type: 'tick', ticks, state: state.state });
      }

      // `type` is set last so a stray argument cannot rename the action.
      const action = { ...args, type: name };
      const result = applyAction(this.cluster, action);
      // A failed action is a tool-level error, not a protocol error, so the
      // client sees the message instead of a JSON-RPC error object.
      return this.toolResult(id, result, result.ok === false);
    } catch (error) {
      log(`tool ${name} threw: ${String(error)}`);
      return this.error(id, INTERNAL_ERROR, `tool ${name} failed: ${String(error)}`);
    }
  }

  result(id, result) {
    return { jsonrpc: '2.0', id, result };
  }

  toolResult(id, payload, isError = false) {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        isError,
      },
    };
  }

  error(id, code, message) {
    return { jsonrpc: '2.0', id, error: { code, message } };
  }
}

/** Parses one line into a request object, or returns a parse-error response. */
function parseLine(line) {
  if (line.trim().length === 0) return { skip: true };
  try {
    const value = JSON.parse(line);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return { error: 'request must be a JSON object' };
    }
    return { request: value };
  } catch (error) {
    return { error: `invalid JSON: ${String(error)}` };
  }
}

/** Starts reading newline-delimited requests from stdin. */
function main() {
  let bug;
  try {
    bug = parseBugArgument(process.argv.slice(2));
  } catch (error) {
    // Startup misconfiguration: report on stderr and refuse to serve.
    log(String(error instanceof Error ? error.message : error));
    process.exit(2);
    return;
  }

  const server = new Server({ seed: Number(process.env.RAFT_SEED ?? 1), bug });
  log(`started, seed ${server.cluster.seed}, planted bug ${bug ?? 'none'}`);

  const reader = new FrameReader();

  /** Writes one response in the framing its request arrived in. */
  function write(payload, framing) {
    process.stdout.write(encodeFrame(payload, framing));
  }

  /** Answers one framed message. */
  function respond(message) {
    const framing = message.framing;

    const parsed = parseLine(message.body);
    if (parsed.skip) return;

    if (parsed.error) {
      log(`parse error: ${parsed.error}`);
      write(
        { jsonrpc: '2.0', id: null, error: { code: PARSE_ERROR, message: parsed.error } },
        framing,
      );
      return;
    }

    const request = parsed.request;
    if (request.jsonrpc !== undefined && request.jsonrpc !== '2.0') {
      write(server.error(request.id ?? null, INVALID_REQUEST, 'jsonrpc must be "2.0"'), framing);
      return;
    }

    let response;
    try {
      response = server.handle(request);
    } catch (error) {
      log(`handler threw: ${String(error)}`);
      response = server.error(request.id ?? null, INTERNAL_ERROR, String(error));
    }

    if (response) write(response, framing);
  }

  process.stdin.on('data', (chunk) => {
    for (const message of reader.push(chunk)) {
      if (message.error) {
        log(`frame error: ${message.error}`);
        write(
          { jsonrpc: '2.0', id: null, error: { code: PARSE_ERROR, message: message.error } },
          message.framing,
        );
        continue;
      }
      if (message.skip) continue;
      respond(message);
    }
  });

  process.stdin.on('end', () => {
    log('stdin closed, exiting');
    process.exit(0);
  });
}

// Only run when executed directly, so tests can import the argument parser.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
