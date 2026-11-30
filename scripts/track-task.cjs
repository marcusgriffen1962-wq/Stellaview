#!/usr/bin/env node
'use strict';

// Report progress on any finite job from a shell script, build step or terminal.
// The dashboard reads the same file and renders progress plus an ETA.
//
//   node scripts/track-task.cjs start "Download model" --total 3.44e9 --unit bytes
//   node scripts/track-task.cjs progress <id> 1200000000
//   node scripts/track-task.cjs finish <id> done
//   node scripts/track-task.cjs list

const {
  TASKS_FILE,
  getTasksSnapshot,
  upsertTask,
  finishTask,
  deleteTask,
  clearTasks,
} = require('../electron/tasks.cjs');

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }
    const key = token.slice(2);
    const equals = key.indexOf('=');
    if (equals >= 0) {
      flags[key.slice(0, equals)] = key.slice(equals + 1);
    } else if (argv[index + 1] !== undefined && !argv[index + 1].startsWith('--')) {
      flags[key] = argv[index + 1];
      index += 1;
    } else {
      flags[key] = 'true';
    }
  }
  return { positionals, flags };
}

function usage() {
  process.stderr.write(
    [
      'Usage: track-task <command> [options]',
      '',
      'Commands:',
      '  start [label] [--id ID] [--total N] [--unit U] [--kind K] [--detail D]',
      '  progress <id> <current> [--total N] [--unit U] [--rate N] [--eta N] [--detail D]',
      '  finish <id> [done|failed|canceled] [--at MS]',
      '  delete <id>',
      '  list',
      '  clear [status]',
      '  path',
      '',
      `Tasks file: ${TASKS_FILE}`,
      '',
    ].join('\n')
  );
}

function output(value, asJson) {
  if (asJson) {
    process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
    return;
  }
  if (typeof value === 'string') process.stdout.write(`${value}\n`);
}

function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const clean = args.filter((argument) => argument !== '--json');
  const command = clean.shift();
  if (!command) {
    usage();
    process.exit(1);
  }

  const { positionals, flags } = parseArgs(clean);

  if (command === 'path') {
    output(TASKS_FILE, asJson);
    return;
  }

  if (command === 'start') {
    const task = upsertTask({
      id: flags.id,
      label: positionals[0] || flags.label || 'Untitled task',
      total: flags.total,
      unit: flags.unit,
      kind: flags.kind,
      detail: flags.detail,
      startedAt: flags.started,
      source: flags.source || 'cli',
      status: 'running',
      current: 0,
    });
    output(asJson ? task : `Tracking "${task.label}" as ${task.id}`, asJson);
    return;
  }

  if (command === 'progress') {
    const id = positionals[0] || flags.id;
    const current = positionals[1] !== undefined ? positionals[1] : flags.current;
    if (!id || current === undefined) {
      usage();
      process.exit(1);
    }
    const existing = getTasksSnapshot().tasks.find((task) => task.id === id);
    let rate = flags.rate;
    if (rate === undefined && existing && existing.status === 'running') {
      const elapsed = (Date.now() - existing.startedAt) / 1000;
      const next = Number(current);
      if (Number.isFinite(next) && next >= 0 && elapsed > 0) rate = String(next / elapsed);
    }
    const task = upsertTask({
      id,
      current,
      total: flags.total,
      unit: flags.unit,
      detail: flags.detail,
      rate,
      etaSeconds: flags.eta,
      status: 'running',
      source: existing ? existing.source : 'cli',
    });
    output(asJson ? task : `${task.id}: ${task.percent === null ? '?' : `${task.percent.toFixed(1)}%`} · ETA ${task.etaSeconds === null ? '—' : `${Math.round(task.etaSeconds)}s`}`, asJson);
    return;
  }

  if (command === 'finish') {
    const id = positionals[0] || flags.id;
    if (!id) {
      usage();
      process.exit(1);
    }
    const task = finishTask(id, positionals[1] || flags.status || 'done', {
      finishedAt: flags.at,
    });
    if (!task) {
      process.stderr.write(`No task found with id ${id}\n`);
      process.exit(1);
    }
    output(asJson ? task : `${task.id}: ${task.status}`, asJson);
    return;
  }

  if (command === 'delete') {
    const id = positionals[0] || flags.id;
    if (!id) {
      usage();
      process.exit(1);
    }
    const removed = deleteTask(id);
    output(asJson ? { removed } : `Removed ${removed} task(s)`, asJson);
    return;
  }

  if (command === 'clear') {
    const removed = clearTasks(positionals[0] || flags.status || null);
    output(asJson ? { removed } : `Cleared ${removed} task(s)`, asJson);
    return;
  }

  if (command === 'list') {
    const snapshot = getTasksSnapshot();
    if (asJson) {
      output(snapshot, true);
      return;
    }
    if (!snapshot.tasks.length) {
      process.stdout.write('No tracked tasks.\n');
      return;
    }
    for (const task of snapshot.tasks) {
      const progress = task.percent === null ? '—' : `${task.percent.toFixed(1)}%`;
      const eta = task.etaSeconds === null ? '—' : `${Math.round(task.etaSeconds)}s`;
      process.stdout.write(`${task.id}  ${task.status.padEnd(9)} ${progress.padStart(6)}  ETA ${eta.padStart(7)}  ${task.label}\n`);
    }
    return;
  }

  usage();
  process.exit(1);
}

main();
