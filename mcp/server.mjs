/**
 * Stdio MCP server for the Raft Chaos Arena.
 *
 * Speaks JSON-RPC 2.0 over newline-delimited stdin and stdout. One headless
 * `Cluster` lives for the lifetime of the process, so tools mutate shared
 * state. Nothing except JSON-RPC messages is ever written to stdout; every
 * log line goes to stderr.
 *
 * No third-party dependencies: the engine is compiled to plain JavaScript
 * under `vendor/engine` by `npm run build`, and Node built-ins do the rest.
 */

import { createInterface } from 'node:readline';
import { applyAction } from './vendor/engine/chaos.js';
import { Cluster } from './vendor/engine/cluster.js';

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_NAME = 'raft-chaos-arena';
const SERVER_VERSION = '0.1.0';

/** Ticks a single `tick` call may advance, so a bad argument cannot hang us. */
const MAX_TICKS_PER_CALL = 100_000;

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
    this.cluster = new Cluster({ seed: options.seed ?? 1 });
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
  const server = new Server({ seed: Number(process.env.RAFT_SEED ?? 1) });
  log(`started, seed ${server.cluster.seed}`);

  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });

  input.on('line', (line) => {
    const parsed = parseLine(line);
    if (parsed.skip) return;

    if (parsed.error) {
      log(`parse error: ${parsed.error}`);
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: PARSE_ERROR, message: parsed.error },
        })}\n`,
      );
      return;
    }

    const request = parsed.request;
    if (request.jsonrpc !== undefined && request.jsonrpc !== '2.0') {
      const response = server.error(
        request.id ?? null,
        INVALID_REQUEST,
        'jsonrpc must be "2.0"',
      );
      process.stdout.write(`${JSON.stringify(response)}\n`);
      return;
    }

    let response;
    try {
      response = server.handle(request);
    } catch (error) {
      log(`handler threw: ${String(error)}`);
      response = server.error(request.id ?? null, INTERNAL_ERROR, String(error));
    }

    if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
  });

  input.on('close', () => {
    log('stdin closed, exiting');
    process.exit(0);
  });
}

main();
