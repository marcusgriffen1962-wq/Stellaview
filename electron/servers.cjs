'use strict';

const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

// Services Stellaview can identify by name. Anything else is still listed —
// it just gets a generic description based on its process and port.
const SERVICE_CATALOGUE = [
  {
    id: 'omniroute',
    name: 'OmniRoute',
    pattern: /omniroute/i,
    category: 'ai',
    description:
      'Local AI gateway that routes coding tools and apps across many model providers through one endpoint.',
    portNotes: {
      20128: 'Dashboard and OpenAI-compatible /v1 API',
      20131: 'Realtime WebSocket bridge',
      20132: 'Auxiliary service',
    },
    ports: [20128, 20131, 20132],
    watch: true,
  },
  {
    id: 'lmstudio',
    name: 'LM Studio',
    pattern: /lm[\s_-]?studio|lmstudio|llmster/i,
    category: 'ai',
    description:
      'Desktop app for running local language models with an OpenAI-compatible API.',
    portNotes: { 1234: 'Model API' },
    ports: [1234],
    watch: true,
  },
  {
    id: 'ollama',
    name: 'Ollama',
    pattern: /ollama/i,
    category: 'ai',
    description: 'Local model server with an OpenAI-compatible API.',
    portNotes: { 11434: 'Model API' },
    ports: [11434],
    watch: true,
  },
  {
    id: 'llama',
    name: 'llama.cpp server',
    pattern: /llama[-_ ]?server|llama\.cpp/i,
    category: 'ai',
    description: 'HTTP server for GGUF models. Often used for local embeddings or inference.',
    portNotes: { 8080: 'Embedding and inference API' },
    ports: [8080],
    watch: true,
  },
  {
    id: 'openviking',
    name: 'OpenViking',
    pattern: /openviking/i,
    category: 'ai',
    description: 'Local knowledge and vector service used to index and search context.',
    portNotes: { 1933: 'Knowledge API' },
    ports: [1933],
    watch: true,
  },
  {
    id: 'vllm',
    name: 'vLLM',
    pattern: /vllm/i,
    category: 'ai',
    description: 'High-throughput inference server for large language models.',
    portNotes: { 8000: 'Model API' },
    ports: [8000],
    watch: true,
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    pattern: /opencode/i,
    category: 'tool',
    description: 'Local API server for the OpenCode coding agent.',
    ports: [],
    watch: true,
  },
  {
    id: 'orca',
    name: 'Orca',
    pattern: /orca[-_ ]?(ide|agents|daemon)|orca-ide/i,
    category: 'tool',
    description: "Orca desktop app's local APIs for agent sessions and workspace integration.",
    ports: [],
    watch: false,
  },
  {
    id: 'codeserver',
    name: 'code-server',
    pattern: /code-server/i,
    category: 'tool',
    description: 'Browser-based VS Code instance served from this machine.',
    portNotes: { 8080: 'Editor web UI' },
    ports: [8080],
    watch: true,
  },
  {
    id: 'web',
    name: 'Web server',
    pattern: /nginx|caddy|httpd|apache2/i,
    category: 'web',
    description: 'Web server or reverse proxy serving local sites and applications.',
    ports: [],
    watch: false,
  },
  {
    id: 'database',
    name: 'Database',
    pattern: /postgres|mysqld|mariadbd|mongod|redis-server|valkey/i,
    category: 'database',
    description: 'Local database or cache accepting client connections.',
    ports: [],
    watch: false,
  },
  {
    id: 'docker',
    name: 'Docker',
    pattern: /dockerd/i,
    category: 'tool',
    description: 'Docker daemon API used to manage local containers.',
    ports: [],
    watch: false,
  },
  {
    id: 'cups',
    name: 'CUPS printing',
    pattern: /cupsd|cups/i,
    category: 'system',
    description: 'Print spooler exposing printer discovery and job management.',
    portNotes: { 631: 'IPP / HTTP printing' },
    ports: [631],
    watch: false,
  },
  {
    id: 'dns',
    name: 'Local DNS resolver',
    pattern: /systemd-resolved|dnsmasq|named|resolved/i,
    category: 'system',
    description: 'DNS resolver stub used by the system to translate hostnames.',
    portNotes: { 53: 'DNS' },
    ports: [53],
    watch: false,
  },
  {
    id: 'ssh',
    name: 'SSH server',
    pattern: /sshd/i,
    category: 'system',
    description: 'Remote shell access over SSH.',
    portNotes: { 22: 'SSH' },
    ports: [22],
    watch: false,
  },
];

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

function safeExec(command, args, timeout = 2500) {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      timeout,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return '';
  }
}

function hexIpv4(hex) {
  const bytes = (hex.match(/../g) || []).reverse().map((byte) => parseInt(byte, 16));
  return bytes.length === 4 ? bytes.join('.') : hex;
}

function hexIpv6(hex) {
  if (/^0+$/.test(hex)) return '::';
  // /proc stores ::1 as 24 zero nibbles followed by 01000000 (little-endian).
  if (/^0{24}01000000$/.test(hex) || /^0{31}1$/.test(hex)) return '::1';
  const groups = [];
  for (let index = 0; index < 8; index += 1) {
    const word = (hex.slice(index * 8, index * 8 + 8).match(/../g) || [])
      .reverse()
      .join('');
    groups.push(word.replace(/^0+/, '') || '0');
  }
  return groups.join(':');
}

function parseProcNet(file, family) {
  const rows = [];
  const text = readText(file);
  for (const line of text.split('\n').slice(1)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 10 || fields[3] !== '0A') continue;
    const [rawAddress, rawPort] = fields[1].split(':');
    const port = parseInt(rawPort, 16);
    const inode = fields[9];
    if (!Number.isFinite(port) || !inode || inode === '0') continue;
    rows.push({
      address: family === 'ipv4' ? hexIpv4(rawAddress) : hexIpv6(rawAddress),
      port,
      inode,
    });
  }
  return rows;
}

function mapInodesToPids(listeners) {
  const wanted = new Set(listeners.map((listener) => listener.inode));
  const result = new Map();
  let pids = [];
  try {
    pids = fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name));
  } catch {
    return result;
  }

  for (const pid of pids) {
    let fds = [];
    try {
      fds = fs.readdirSync(`/proc/${pid}/fd`);
    } catch {
      continue;
    }
    for (const fd of fds) {
      let link = '';
      try {
        link = fs.readlinkSync(`/proc/${pid}/fd/${fd}`);
      } catch {
        continue;
      }
      const match = /^socket:\[(\d+)\]$/.exec(link);
      if (match && wanted.has(match[1]) && !result.has(match[1])) {
        result.set(match[1], Number(pid));
      }
    }
  }
  return result;
}

function cleanCommand(raw) {
  return raw.replace(/\0/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 320);
}

function linuxProcessInfo(pid, cache) {
  if (!pid) return { pid: null, name: 'unknown', command: '' };
  if (cache.has(pid)) return cache.get(pid);

  const name = readText(`/proc/${pid}/comm`) || `PID ${pid}`;
  let command = cleanCommand(readText(`/proc/${pid}/cmdline`));
  const status = readText(`/proc/${pid}/status`);
  const parent = /^PPid:\s*(\d+)/m.exec(status);
  if (parent) {
    const parentCommand = cleanCommand(readText(`/proc/${parent[1]}/cmdline`));
    if (parentCommand && !command.includes(parentCommand)) {
      command = `${command} ${parentCommand}`.trim();
    }
  }

  const info = { pid, name, command };
  cache.set(pid, info);
  return info;
}

function linuxListeners() {
  const listeners = [
    ...parseProcNet('/proc/net/tcp', 'ipv4'),
    ...parseProcNet('/proc/net/tcp6', 'ipv6'),
  ];
  if (!listeners.length) return [];

  const owners = mapInodesToPids(listeners);
  return listeners.map((listener) => ({
    ...listener,
    pid: owners.get(listener.inode) || null,
  }));
}

function parseAddress(value) {
  const trimmed = value.trim();
  if (trimmed === '*' || trimmed === '0.0.0.0' || trimmed === '::') {
    return { address: trimmed === '*' ? '0.0.0.0' : trimmed, port: 0 };
  }
  const bracketed = /^\[(.*)\]:(\d+)$/.exec(trimmed);
  if (bracketed) return { address: bracketed[1], port: Number(bracketed[2]) };
  const colon = trimmed.lastIndexOf(':');
  if (colon === -1) return { address: trimmed, port: 0 };
  return { address: trimmed.slice(0, colon), port: Number(trimmed.slice(colon + 1)) };
}

function macListeners() {
  const output = safeExec('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pn']);
  if (!output) return [];

  const listeners = [];
  let pid = null;
  for (const line of output.split('\n')) {
    if (line.startsWith('p')) {
      pid = Number(line.slice(1));
      continue;
    }
    if (!line.startsWith('n') || !pid) continue;
    const { address, port } = parseAddress(line.slice(1));
    if (port) listeners.push({ address, port, pid });
  }
  return listeners;
}

function windowsListeners() {
  const output = safeExec(
    'powershell',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '$c = Get-NetTCPConnection -State Listen | Select-Object LocalAddress,LocalPort,OwningProcess; ' +
        '$p = Get-CimInstance Win32_Process | Select-Object ProcessId,Name,CommandLine; ' +
        '$c | ForEach-Object { $proc = $p | Where-Object ProcessId -eq $_.OwningProcess; ' +
        '"$($_.LocalAddress)|$($_.LocalPort)|$($_.OwningProcess)|$($proc.Name)|$($proc.CommandLine)" }',
    ],
    5000
  );
  if (!output) return [];

  return output
    .split('\n')
    .map((line) => line.trim().split('|'))
    .filter((fields) => fields.length >= 3 && Number.isFinite(Number(fields[1])))
    .map((fields) => ({
      address: fields[0],
      port: Number(fields[1]),
      pid: Number(fields[2]) || null,
      name: fields[3] || '',
      command: cleanCommand(fields.slice(4).join('|')),
    }));
}

function externalProcessInfo(pid, fallback, cache) {
  if (!pid) return { pid: null, name: fallback?.name || 'unknown', command: fallback?.command || '' };
  if (cache.has(pid)) return cache.get(pid);
  if (fallback?.name || fallback?.command) {
    const info = { pid, name: fallback.name || `PID ${pid}`, command: fallback.command || '' };
    cache.set(pid, info);
    return info;
  }

  const output = safeExec('ps', ['-p', String(pid), '-o', 'comm=,args=']);
  const fields = output.trim().split(/\s+/);
  const info = {
    pid,
    name: fields[0] || `PID ${pid}`,
    command: cleanCommand(output),
  };
  cache.set(pid, info);
  return info;
}

function describePorts(notes, ports) {
  return ports
    .map((port) => (notes && notes[port] ? `${port}: ${notes[port]}` : String(port)))
    .join(' · ');
}

function buildServers(listeners, processInfo) {
  const groups = new Map();

  for (const listener of listeners) {
    if (!listener.port) continue;
    const info = processInfo(listener.pid, listener);
    const haystack = `${info.name} ${info.command}`;
    // Root-owned sockets often have no readable PID, so fall back to the well-known port.
    const catalogue =
      SERVICE_CATALOGUE.find((service) => service.pattern.test(haystack)) ||
      SERVICE_CATALOGUE.find(
        (service) =>
          service.ports.includes(listener.port) ||
          (service.portNotes && Object.prototype.hasOwnProperty.call(service.portNotes, listener.port))
      );
    const processName = info.pid ? info.name : 'system service';
    const key = catalogue
      ? catalogue.id
      : `pid-${info.pid || 'socket'}-${processName.toLowerCase().replace(/\W+/g, '')}`;

    let group = groups.get(key);
    if (!group) {
      group = {
        id: key,
        name: catalogue ? catalogue.name : info.name,
        description: catalogue
          ? catalogue.description
          : `Listening TCP service owned by ${processName}${info.pid ? ` (PID ${info.pid})` : ''}.`,
        category: catalogue ? catalogue.category : 'generic',
        known: Boolean(catalogue),
        portNotes: catalogue ? catalogue.portNotes : null,
        process: processName,
        command: info.command,
        ports: new Set(),
        addresses: new Set(),
        pids: new Set(),
      };
      groups.set(key, group);
    }
    group.ports.add(listener.port);
    group.addresses.add(listener.address);
    if (info.pid) group.pids.add(info.pid);
  }

  return Array.from(groups.values())
    .map((group) => {
      const ports = Array.from(group.ports).sort((a, b) => a - b);
      const addresses = Array.from(group.addresses);
      const network = addresses.some(
        (address) =>
          address === '0.0.0.0' ||
          address === '::' ||
          (!address.startsWith('127.') && address !== '::1' && address !== '*')
      );
      const portDetail = describePorts(group.portNotes, ports);
      return {
        id: group.id,
        name: group.name,
        description: group.description,
        detail: group.known
          ? portDetail
          : group.command
            ? group.command
            : `Listening on ${ports.join(', ')}`,
        category: group.category,
        known: group.known,
        ports,
        addresses,
        scope: network ? 'network' : 'local',
        pids: Array.from(group.pids).sort((a, b) => a - b),
        process: group.process,
      };
    })
    .sort((a, b) => {
      if (a.known !== b.known) return a.known ? -1 : 1;
      if (a.category !== b.category) return a.category.localeCompare(b.category);
      return a.name.localeCompare(b.name);
    });
}

function buildWatched(running) {
  return SERVICE_CATALOGUE.filter((service) => service.watch).map((service) => ({
    id: service.id,
    name: service.name,
    purpose: service.description,
    ports: service.ports,
    running: running.has(service.id),
  }));
}

function createServersSnapshot() {
  let listeners = [];
  let source = 'unavailable';
  let error = null;
  let processInfo;

  try {
    if (process.platform === 'linux') {
      listeners = linuxListeners();
      source = 'proc';
      const cache = new Map();
      processInfo = (pid) => linuxProcessInfo(pid, cache);
    } else if (process.platform === 'darwin') {
      listeners = macListeners();
      source = 'lsof';
      const cache = new Map();
      processInfo = (pid, fallback) => externalProcessInfo(pid, fallback, cache);
    } else if (process.platform === 'win32') {
      listeners = windowsListeners();
      source = 'PowerShell';
      const cache = new Map();
      processInfo = (pid, fallback) => externalProcessInfo(pid, fallback, cache);
    }
  } catch (caught) {
    error = caught && caught.message ? caught.message : String(caught);
  }

  const servers = buildServers(listeners, processInfo || (() => ({ pid: null, name: 'unknown', command: '' })));
  const running = new Set(servers.filter((server) => server.known).map((server) => server.id));
  return {
    timestamp: Date.now(),
    servers,
    watched: buildWatched(running),
    source,
    error,
  };
}

module.exports = { createServersSnapshot };
