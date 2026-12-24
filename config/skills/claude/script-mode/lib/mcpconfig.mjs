import nodeOs from 'node:os';
import nodePath from 'node:path';

// Captured at module load (the guard preload, before any script runs).
const { Error, Map, Object, Set, URL } = globalThis;
const path = Object.freeze({ ...nodePath });
const os = Object.freeze({ homedir: nodeOs.homedir });

const key = (value) => path.resolve(value).toLowerCase();

function configured(name, { root, claudeJson, policy }) {
  if (Object.hasOwn(claudeJson.mcpServers ?? {}, name)) return claudeJson.mcpServers[name];
  const projects = new Map(Object.entries(claudeJson.projects ?? {}).map(([folder, project]) => [key(folder), project]));
  let folder = path.resolve(root);
  for (;;) {
    const servers = projects.get(key(folder))?.mcpServers ?? {};
    if (Object.hasOwn(servers, name)) return servers[name];
    const parent = path.dirname(folder);
    if (parent === folder) break;
    folder = parent;
  }
  const home = projects.get(key(os.homedir()))?.mcpServers ?? {};
  if (Object.hasOwn(home, name)) return home[name];
  return policy.mcp.extraServers?.[name];
}

export function findServer(name, { root, claudeJson, policy }) {
  if (!Object.hasOwn(policy.mcp.servers, name)) {
    throw new Error(`script-mode: blocked mcp: server ${name} not in policy`);
  }
  const server = configured(name, { root, claudeJson, policy });
  if (!server) throw new Error(`script-mode: blocked mcp: server ${name} not configured`);
  if (server.type === 'http' || (!server.type && server.url)) {
    return { type: 'http', url: server.url, headers: { ...server.headers } };
  }
  if ((!server.type || server.type === 'stdio') && typeof server.command === 'string') {
    return { type: 'stdio', command: server.command, args: [...(server.args ?? [])], env: { ...server.env } };
  }
  throw new Error(`script-mode: blocked mcp: server ${name} has unsupported type`);
}

export function mcpAllowances({ root, claudeJson, policy }) {
  const argv = [];
  const hosts = new Set();
  for (const name of Object.keys(policy.mcp.servers)) {
    if (!configured(name, { root, claudeJson, policy })) continue;
    const server = findServer(name, { root, claudeJson, policy });
    if (server.type === 'stdio') argv.push([server.command, ...server.args]);
    else hosts.add(new URL(server.url).hostname);
  }
  return { argv, hosts: [...hosts] };
}
