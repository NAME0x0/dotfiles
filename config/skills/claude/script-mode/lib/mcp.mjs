import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HOME, loadPolicy } from './config.mjs';
import { findServer } from './mcpconfig.mjs';

export async function mcp(name, { root = process.env.SCRIPT_MODE_ROOT ?? process.cwd(), _transport } = {}) {
  const policy = loadPolicy();
  let claudeJson;
  try {
    claudeJson = JSON.parse(fs.readFileSync(
      process.env.SCRIPT_MODE_CLAUDE_JSON || path.join(os.homedir(), '.claude.json'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    claudeJson = {};
  }
  const server = findServer(name, { root, claudeJson, policy });
  const allow = policy.mcp.servers[name].allow;
  const sdk = path.resolve(process.env.SCRIPT_MODE_HOME || HOME,
    'node_modules/@modelcontextprotocol/sdk/dist/esm');
  if (!fs.existsSync(sdk)) throw new Error('script-mode: blocked mcp: sdk not installed');
  const [{ Client }, { StdioClientTransport }, { StreamableHTTPClientTransport }] = await Promise.all(
    ['client/index.js', 'client/stdio.js', 'client/streamableHttp.js']
      .map((file) => import(pathToFileURL(path.join(sdk, file)).href)));
  const transport = _transport ?? (server.type === 'stdio'
    ? new StdioClientTransport({ command: server.command, args: server.args, env: server.env, stderr: 'pipe' })
    : new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: server.headers } }));
  // Consume piped diagnostics so a noisy server cannot block its own stdout responses.
  transport.stderr?.resume();
  const client = new Client({ name: 'script-mode', version: '2.0.0' });
  let closing;
  // The SDK client owns and closes its transport; share one close across repeated calls.
  const close = () => closing ??= client.close();
  try {
    await client.connect(transport);
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
  return {
    async tools() {
      const tools = [];
      let cursor;
      do {
        const page = await client.listTools(cursor === undefined ? undefined : { cursor });
        tools.push(...page.tools.map(({ name, description }) => ({ name, description })));
        cursor = page.nextCursor;
      } while (cursor);
      return tools;
    },
    async call(tool, args, { timeout } = {}) {
      if (allow !== '*' && !(Array.isArray(allow) && allow.includes(tool))) {
        throw new Error(`script-mode: blocked mcp: ${name}.${tool} not allowed`);
      }
      const result = await client.callTool({ name: tool, arguments: args }, undefined,
        { timeout: timeout ?? 600000, resetTimeoutOnProgress: true });
      const text = (result.content ?? []).filter((part) => part.type === 'text').map((part) => part.text);
      if (result.isError === true) {
        throw new Error(`script-mode: mcp error: ${name}.${tool}: ${(text[0] ?? '').slice(0, 500)}`);
      }
      if (result.structuredContent !== undefined) return result.structuredContent;
      const joined = text.join('\n');
      try {
        return JSON.parse(joined);
      } catch {
        return joined;
      }
    },
    close,
  };
}
