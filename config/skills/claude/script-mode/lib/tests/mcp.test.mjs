import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { HOME } from '../config.mjs';

const tmp = fileURLToPath(new URL('./.tmp/', import.meta.url));
const installedSdk = path.join(process.env.SCRIPT_MODE_HOME || HOME, 'node_modules/@modelcontextprotocol/sdk/dist/esm/client');

class StubTransport {
  sends = [];
  closes = 0;
  result = { content: [] };

  async start() {}
  async close() {
    this.closes++;
    this.onclose?.();
  }
  async send(message) {
    this.sends.push(message);
    if (message.id === undefined) return;
    let result;
    if (message.method === 'initialize') {
      result = { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: 'unit-stub', version: '1' } };
    } else if (message.method === 'tools/list') {
      result = message.params?.cursor
        ? { tools: [{ name: 'observe_native_calls', description: 'Runtime observation', inputSchema: { type: 'object' } }] }
        : { tools: [{ name: 'binary_overview', description: 'Static overview', inputSchema: { type: 'object' } }],
          nextCursor: 'page-2' };
    } else {
      assert.equal(message.method, 'tools/call');
      result = this.result;
    }
    queueMicrotask(() => this.onmessage({ jsonrpc: '2.0', id: message.id, result }));
  }
}

function fixture(t, { sdk = true, allow = ['binary_overview'] } = {}) {
  fs.mkdirSync(tmp, { recursive: true });
  const base = fs.mkdtempSync(path.join(tmp, 'mcp naïve-'));
  const saved = Object.fromEntries(['SCRIPT_MODE_HOME', 'SCRIPT_MODE_CLAUDE_JSON', 'SCRIPT_MODE_POLICY',
    'SCRIPT_MODE_ROOT'].map((name) => [name, process.env[name]]));
  const transports = [];
  t.after(async () => {
    try {
      for (const transport of transports) {
        if (transport.closes === 0) await transport.close();
      }
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      assert.ok(path.resolve(base).startsWith(`${path.resolve(tmp)}${path.sep}`));
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
  const home = path.join(base, 'home');
  const root = path.join(base, 'root');
  fs.mkdirSync(home);
  fs.mkdirSync(root);
  process.env.SCRIPT_MODE_HOME = home;
  process.env.SCRIPT_MODE_ROOT = root;
  process.env.SCRIPT_MODE_CLAUDE_JSON = path.join(base, 'claude.json');
  process.env.SCRIPT_MODE_POLICY = path.join(base, 'policy.json');
  fs.writeFileSync(process.env.SCRIPT_MODE_CLAUDE_JSON, JSON.stringify({ mcpServers: {
    rea: { command: 'never-start-this-server', args: ['--unit-only'] },
  } }));
  fs.writeFileSync(process.env.SCRIPT_MODE_POLICY, JSON.stringify({ mcp: {
    servers: { rea: { allow } }, extraServers: {},
  } }));
  if (sdk) {
    const client = path.join(home, 'node_modules/@modelcontextprotocol/sdk/dist/esm/client');
    fs.mkdirSync(client, { recursive: true });
    fs.writeFileSync(path.join(home, 'package.json'), '{"type":"module"}');
    // Forward to the installed SDK without copying dependencies or writing outside this fixture.
    for (const file of ['index.js', 'stdio.js', 'streamableHttp.js']) {
      fs.writeFileSync(path.join(client, file),
        `export * from ${JSON.stringify(pathToFileURL(path.join(installedSdk, file)).href)};\n`);
    }
  }
  const transport = new StubTransport();
  transports.push(transport);
  const open = async (name = 'rea', options = {}) => {
    const { mcp } = await import('../mcp.mjs');
    return mcp(name, { root, _transport: transport, ...options });
  };
  return { home, root, transport, open };
}

test('a disallowed tool throws before the stub records any send', async (t) => {
  const { open, transport } = fixture(t);
  const server = await open();
  transport.sends.length = 0;
  await assert.rejects(server.call('observe_native_calls', {}), {
    message: 'script-mode: blocked mcp: rea.observe_native_calls not allowed',
  });
  assert.deepEqual(transport.sends, []);
});

test('an allowed tool returns structuredContent when present', async (t) => {
  const { open, transport } = fixture(t);
  transport.result = { structuredContent: { format: 'PE' }, content: [{ type: 'text', text: 'fallback' }] };
  const server = await open();
  const args = { path: 'C:/example.exe' };
  assert.deepEqual(await server.call('binary_overview', args), { format: 'PE' });
  assert.deepEqual(transport.sends.at(-1).params, { name: 'binary_overview', arguments: args });
});

test('M1: callTool gets the ten-minute default or explicit timeout and resets on progress', async (t) => {
  const { open, home, transport } = fixture(t);
  const server = await open();
  const { Client } = await import(pathToFileURL(path.join(home, 'node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js')).href);
  const original = Client.prototype.callTool;
  const options = [];
  t.mock.method(Client.prototype, 'callTool', function (...args) {
    options.push(args[2]);
    return original.apply(this, args);
  });
  for (const value of [undefined, { timeout: 45_000 }, { timeout: 0 }, { timeout: null }]) {
    await server.call('binary_overview', {}, value);
  }
  assert.deepEqual(options, [600000, 45000, 0, 600000].map((timeout) => ({ timeout, resetTimeoutOnProgress: true })));
  assert.equal(transport.sends.filter((message) => message.method === 'tools/call').length, 4);
});

test('an allowed tool returns parsed JSON text', async (t) => {
  const { open, transport } = fixture(t);
  transport.result = { content: [{ type: 'text', text: '{"format":' },
    { type: 'image', data: 'AA==', mimeType: 'image/png' }, { type: 'text', text: '"PE"}' }] };
  assert.deepEqual(await (await open()).call('binary_overview', {}), { format: 'PE' });
});

test('isError throws with the server and tool in the message', async (t) => {
  const { open, transport } = fixture(t);
  transport.result = { isError: true, structuredContent: { ignored: true }, content: [
    { type: 'image', data: 'AA==', mimeType: 'image/png' },
    { type: 'text', text: 'x'.repeat(501) }, { type: 'text', text: 'ignored second text' },
  ] };
  await assert.rejects((await open()).call('binary_overview', {}), {
    message: `script-mode: mcp error: rea.binary_overview: ${'x'.repeat(500)}`,
  });
});

test('close() twice is safe', async (t) => {
  const { open, transport } = fixture(t);
  const server = await open();
  await Promise.all([server.close(), server.close()]);
  await server.close();
  assert.equal(transport.closes, 1);
});

test('an unknown server throws the findServer not-in-policy message', async (t) => {
  const { open, transport } = fixture(t);
  await assert.rejects(open('unknown'), { message: 'script-mode: blocked mcp: server unknown not in policy' });
  assert.deepEqual(transport.sends, []);
});

test('a missing SDK folder throws sdk not installed', async (t) => {
  const { open, transport } = fixture(t, { sdk: false });
  await assert.rejects(open(), { message: 'script-mode: blocked mcp: sdk not installed' });
  assert.deepEqual(transport.sends, []);
});

test('tools() lists all pages even with an empty allow list', async (t) => {
  const { open, transport } = fixture(t, { allow: [] });
  const server = await open();
  assert.deepEqual(await server.tools(), [
    { name: 'binary_overview', description: 'Static overview' },
    { name: 'observe_native_calls', description: 'Runtime observation' },
  ]);
  transport.sends.length = 0;
  await assert.rejects(server.call('binary_overview', {}), /rea\.binary_overview not allowed/);
  assert.deepEqual(transport.sends, []);
});

test('a wildcard allows any exact tool name', async (t) => {
  const { open, transport } = fixture(t, { allow: '*' });
  transport.result = { content: [{ type: 'text', text: 'true' }] };
  assert.equal(await (await open()).call('other_tool', {}), true);
});

test('tool allow lists match exact names', async (t) => {
  const { open, transport } = fixture(t);
  const server = await open();
  transport.sends.length = 0;
  for (const name of ['binary_overview_extra', 'BINARY_OVERVIEW']) {
    await assert.rejects(server.call(name, {}), { message: `script-mode: blocked mcp: rea.${name} not allowed` });
  }
  assert.deepEqual(transport.sends, []);
});

test('non-JSON text is joined and empty content returns an empty string', async (t) => {
  const { open, transport } = fixture(t);
  const server = await open();
  transport.result = { content: [{ type: 'text', text: 'first' }, { type: 'text', text: 'second' }] };
  assert.equal(await server.call('binary_overview', {}), 'first\nsecond');
  transport.result = { content: [] };
  assert.equal(await server.call('binary_overview', {}), '');
});

test('failed transport startup closes the transport', async (t) => {
  const { open, transport } = fixture(t);
  transport.start = async () => { throw new Error('unit startup failure'); };
  await assert.rejects(open(), { message: 'unit startup failure' });
  assert.equal(transport.closes, 1);
});

test('the default policy allows context7 and only static rea tools', () => {
  const policy = JSON.parse(fs.readFileSync(new URL('../policy.json', import.meta.url), 'utf8'));
  assert.deepEqual(policy.mcp.servers.context7, { allow: '*' });
  // rea and rea-psp share one reviewed static-analysis list (design 8.5), built from the live tool descriptions.
  const rea = policy.mcp.servers.rea.allow;
  assert.deepEqual(policy.mcp.servers['rea-psp'].allow, rea);
  for (const tool of ['open_binary', 'close_binary', 'binary_overview', 'procedure_pseudo_code', 'search_strings', 'set_comment']) {
    assert.ok(rea.includes(tool), `${tool} should be allowed`);
  }
  for (const tool of ['observe_native_calls', 'instrument_with_frida', 'start_frida_session', 'install_adb_package',
    'capture_browser_scenario', 'inspect_web_page', 'execute_rizin_command', 'export_evidence_bundle', 'open_jeb_project']) {
    assert.ok(!rea.includes(tool), `${tool} must not be allowed`);
  }
  assert.deepEqual(policy.mcp.extraServers, {});
});
