'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// One small JSON file is the hand-off between Stellaview and whatever is doing
// the work. Any script can write here (see scripts/track-task.cjs) and the
// dashboard picks it up on its next poll.
const TASKS_DIR = path.join(os.homedir(), '.stellaview');
const TASKS_FILE = path.join(TASKS_DIR, 'tasks.json');

const STATUSES = new Set(['running', 'done', 'failed', 'canceled']);
const KINDS = new Set(['download', 'training', 'build', 'generic']);
const MAX_TASKS = 100;

function ensureStore() {
  fs.mkdirSync(TASKS_DIR, { recursive: true });
  if (!fs.existsSync(TASKS_FILE)) {
    fs.writeFileSync(TASKS_FILE, '[]\n', 'utf8');
  }
}

function readTasks() {
  ensureStore();
  try {
    const parsed = JSON.parse(fs.readFileSync(TASKS_FILE, 'utf8'));
    return Array.isArray(parsed)
      ? parsed.filter((task) => task && typeof task === 'object' && typeof task.id === 'string')
      : [];
  } catch {
    return [];
  }
}

function writeTasks(tasks) {
  ensureStore();
  const temporary = `${TASKS_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(tasks.slice(-MAX_TASKS), null, 2)}\n`, 'utf8');
  fs.renameSync(temporary, TASKS_FILE);
}

function asNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function asNullableNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function asText(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback;
}

function makeId() {
  return `task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalise(raw) {
  const now = Date.now();
  const startedAt = asNullableNumber(raw.startedAt) ?? now;
  const updatedAt = asNullableNumber(raw.updatedAt) ?? startedAt;
  const status = STATUSES.has(raw.status) ? raw.status : 'running';
  const kind = KINDS.has(raw.kind) ? raw.kind : 'generic';
  const current = Math.max(0, asNumber(raw.current, 0));
  const total = asNullableNumber(raw.total);
  const unit = asText(raw.unit) || (kind === 'download' ? 'bytes' : 'steps');

  const explicitPercent = asNullableNumber(raw.percent);
  let percent = null;
  if (explicitPercent !== null) percent = Math.min(100, Math.max(0, explicitPercent));
  else if (total !== null && total > 0) percent = Math.min(100, (current / total) * 100);

  const rate = asNullableNumber(raw.rate);
  let etaSeconds = asNullableNumber(raw.etaSeconds);
  if (etaSeconds === null && status === 'running' && percent !== null && percent > 0 && percent < 100) {
    if (rate !== null && rate > 0 && total !== null) {
      etaSeconds = Math.max(0, (total - current) / rate);
    } else {
      const elapsedSeconds = Math.max(1000, updatedAt - startedAt) / 1000;
      etaSeconds = (elapsedSeconds / percent) * (100 - percent);
    }
  }

  return {
    id: asText(raw.id) || makeId(),
    label: asText(raw.label) || 'Untitled task',
    detail: asText(raw.detail) || null,
    kind,
    status,
    current,
    total,
    unit,
    percent: percent === null ? null : Number(percent.toFixed(1)),
    rate,
    etaSeconds: etaSeconds === null ? null : Math.round(etaSeconds),
    startedAt,
    updatedAt,
    finishedAt: status === 'running' ? null : (asNullableNumber(raw.finishedAt) ?? updatedAt),
    source: asText(raw.source, 'manual'),
  };
}

function upsertTask(input = {}) {
  const tasks = readTasks();
  const id = asText(input.id) || makeId();
  const index = tasks.findIndex((task) => task.id === id);
  const previous = index >= 0 ? normalise(tasks[index]) : null;
  const now = Date.now();
  // CLI flags that were not supplied arrive as undefined; they must not erase
  // a value that was recorded earlier.
  const patch = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));

  const merged = {
    ...(previous || {}),
    ...patch,
    id,
    startedAt: previous ? previous.startedAt : (asNullableNumber(input.startedAt) ?? now),
    updatedAt: asNullableNumber(input.updatedAt) ?? now,
    source: asText(input.source) || (previous ? previous.source : 'manual'),
  };
  // A cached percentage or ETA would otherwise hide a fresh progress reading.
  if ((patch.current !== undefined || patch.total !== undefined) && patch.percent === undefined) {
    delete merged.percent;
  }
  if (patch.current !== undefined && patch.etaSeconds === undefined) {
    delete merged.etaSeconds;
  }

  const task = normalise(merged);

  if (index >= 0) tasks[index] = task;
  else tasks.push(task);
  writeTasks(tasks);
  return task;
}

function finishTask(id, status = 'done', options = {}) {
  const tasks = readTasks();
  const index = tasks.findIndex((task) => task.id === id);
  if (index < 0) return null;

  const nextStatus = STATUSES.has(status) ? status : 'done';
  const existing = normalise(tasks[index]);
  const task = normalise({
    ...existing,
    status: nextStatus,
    current: nextStatus === 'done' && existing.total !== null ? existing.total : existing.current,
    percent: nextStatus === 'done' ? 100 : existing.percent,
    rate: null,
    etaSeconds: null,
    updatedAt: asNullableNumber(options.updatedAt) ?? Date.now(),
    finishedAt: asNullableNumber(options.finishedAt) ?? asNullableNumber(options.updatedAt) ?? Date.now(),
  });

  tasks[index] = task;
  writeTasks(tasks);
  return task;
}

function deleteTask(id) {
  const tasks = readTasks();
  const remaining = tasks.filter((task) => task.id !== id);
  writeTasks(remaining);
  return tasks.length - remaining.length;
}

function clearTasks(status = null) {
  const tasks = readTasks();
  const remaining = status && STATUSES.has(status)
    ? tasks.filter((task) => task.status !== status)
    : [];
  writeTasks(remaining);
  return tasks.length - remaining.length;
}

function getTasksSnapshot() {
  let tasks = [];
  let error = null;
  try {
    tasks = readTasks().map(normalise);
  } catch (caught) {
    error = caught && caught.message ? caught.message : String(caught);
  }

  tasks.sort((a, b) => {
    const aRunning = a.status === 'running' ? 0 : 1;
    const bRunning = b.status === 'running' ? 0 : 1;
    if (aRunning !== bRunning) return aRunning - bRunning;
    return b.updatedAt - a.updatedAt;
  });

  return {
    tasks,
    runningCount: tasks.filter((task) => task.status === 'running').length,
    updatedAt: Date.now(),
    source: TASKS_FILE,
    error,
  };
}

module.exports = {
  TASKS_FILE,
  getTasksSnapshot,
  upsertTask,
  finishTask,
  deleteTask,
  clearTasks,
};
