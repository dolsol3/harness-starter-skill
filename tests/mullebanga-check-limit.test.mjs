import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { createCheckQueue, runChecks } from '../templates/harness/mullebanga-git.mjs';

function repo(t, config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-check-limit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  fs.mkdirSync(path.join(dir, 'harness'));
  fs.writeFileSync(path.join(dir, 'harness/config.json'), JSON.stringify(config));
  fs.writeFileSync(path.join(dir, 'slow.cjs'), `
    const fs = require('node:fs');
    fs.appendFileSync('events', 'start\\n');
    const timer = setInterval(() => {
      if (!fs.existsSync('release')) return;
      clearInterval(timer);
      fs.appendFileSync('events', 'end\\n');
    }, 10);
  `);
  return dir;
}

async function checkLimit(t, config, limit) {
  const dir = repo(t, config);
  const queue = createCheckQueue(dir);
  const events = () => fs.existsSync(path.join(dir, 'events')) ? fs.readFileSync(path.join(dir, 'events'), 'utf8').trim().split('\n') : [];
  const jobs = Array.from({ length: limit + 2 }, () => runChecks(dir, ['node slow.cjs', 'node slow.cjs'], { queue, seconds: 15 }));
  try {
    const deadline = Date.now() + 10000;
    while (events().length < limit && Date.now() < deadline) await delay(10);
    assert.equal(events().length, limit, '상한까지 명령이 실제로 시작한다');
    await delay(80);
    assert.equal(events().length, limit, '실행 칸이 찼으면 나머지 명령은 기다린다');
  } finally {
    fs.writeFileSync(path.join(dir, 'release'), '');
    const results = await Promise.all(jobs);
    assert.ok(results.every(result => result.ok), JSON.stringify(results));
  }
  let active = 0;
  let peak = 0;
  for (const event of events()) {
    active += event === 'start' ? 1 : -1;
    peak = Math.max(peak, active);
  }
  assert.equal(peak, limit);
  assert.equal(active, 0);
  assert.equal(events().length, (limit + 2) * 4);
}

test('확인 명령은 작업들이 공유하는 설정 상한 안에서 실행한다', async t => {
  await checkLimit(t, { 확인명령동시상한: 2 }, 2);
});

test('설정이 없으면 논리 코어 수 절반을 내림한 상한을 쓴다', async t => {
  t.mock.method(os, 'cpus', () => Array(7).fill({}));
  await checkLimit(t, {}, 3);
});

test('코어가 하나이고 설정이 null이면 최소 한 명령을 실행한다', async t => {
  t.mock.method(os, 'cpus', () => [{}]);
  await checkLimit(t, { 확인명령동시상한: null }, 1);
});

test('실패한 확인 명령도 실행 칸을 돌려준다', async t => {
  const dir = repo(t, { 확인명령동시상한: 1 });
  const queue = createCheckQueue(dir);
  const [failed, passed] = await Promise.all([
    runChecks(dir, ['node -e "process.exit(3)"'], { queue }),
    runChecks(dir, ['node -e "console.log(42)"'], { queue }),
  ]);
  assert.equal(failed.exitCode, 3);
  assert.equal(passed.ok, true);
  assert.equal(passed.reports[0].output, '42');
});
