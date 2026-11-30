import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { repo, ok } from './helpers.mjs';

const installer = fileURLToPath(new URL('../scripts/install.mjs', import.meta.url));
// 설치기가 HOME 아래 명부(~/.harness-starter)에 적으므로 진짜 HOME을 건드리지 않게 임시 HOME을 준다.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-home-'));
after(() => fs.rmSync(home, { recursive: true, force: true }));
const env = { ...process.env, HOME: home, USERPROFILE: home };

// Claude Code가 Stop 훅에 넘기는 입력 모양(code.claude.com/docs/en/hooks, 2026-10-12 조회)
const stopInput = (dir, active) => ({ session_id: 's', cwd: dir, hook_event_name: 'Stop', stop_hook_active: active, last_assistant_message: '끝' });

function stop(dir, input) {
  return spawnSync(process.execPath, [path.join(dir, 'harness/stop.mjs')], { cwd: dir, input: JSON.stringify(input), encoding: 'utf8' });
}

const startTask = (dir, title) => {
  const id = ok(dir, '추가', title).match(/T-\d+/)[0];
  ok(dir, '시작', id, '--영역', `src/${id}`, '--확인방법', 'npm test');
  return id;
};

test('an empty ledger passes, but a ready task is announced with no 진행중 task', t => {
  const dir = repo(t);
  const empty = stop(dir, stopInput(dir, false));
  assert.equal(empty.status, 0, empty.stderr);
  assert.equal(empty.stdout, '');
  const id = ok(dir, '추가', '할일만', '--영역', 'src/one', '--확인방법', 'npm test').match(/T-\d+/)[0];
  const todo = stop(dir, stopInput(dir, false));
  assert.match(contextOf(todo), new RegExp(`지금 할 일: ${id}: 시작·물레방아`));
  assert.doesNotMatch(contextOf(todo), /진행중 작업/);
});

test('with 진행중 tasks the stop keeps the short reason', t => {
  const dir = repo(t);
  const ids = [startTask(dir, '하나'), startTask(dir, '둘')];
  const result = stop(dir, stopInput(dir, false));
  assert.equal(result.status, 0, result.stderr);
  const { hookSpecificOutput: output, decision } = JSON.parse(result.stdout);
  assert.equal(decision, undefined, 'feedback, not a hook error');
  assert.equal(output.hookEventName, 'Stop');
  for (const id of ids) assert.match(output.additionalContext, new RegExp(id));
  assert.match(output.additionalContext, /왜 멈추는지 짧게 설명/);
});

test('the same task set passes and changed IDs or statuses wake it even with stop_hook_active', t => {
  const dir = repo(t);
  const id = startTask(dir, '하나');
  assert.match(contextOf(stop(dir, stopInput(dir, true))), /진행중 작업/);
  assert.equal(stop(dir, stopInput(dir, false)).stdout, '');
  assert.equal(stop(dir, stopInput(dir, true)).stdout, '');
  ok(dir, '기록', id, '상태와 무관한 기록', '--설명', '내용만 바뀜', '--이유', '반복 방지 확인');
  assert.equal(stop(dir, stopInput(dir, false)).stdout, '', 'records do not change the task set');
  const second = startTask(dir, '둘');
  assert.match(contextOf(stop(dir, stopInput(dir, true))), new RegExp(second));
  ok(dir, '보류', second, '--사유', '나중에');
  const changed = contextOf(stop(dir, stopInput(dir, true)));
  assert.match(changed, new RegExp(id));
  assert.doesNotMatch(changed, new RegExp(second));
  assert.equal(stop(dir, stopInput(dir, false)).stdout, '');
});

test('a stopped task resumes after status changes without a separate resume record', t => {
  const dir = repo(t);
  const id = startTask(dir, '멈춘 일');
  const second = startTask(dir, '다른 일');
  ok(dir, '기록', id, '물레방아 멈춤', '--설명', '고치기 상한', '--이유', '세 번 실패');
  assert.match(contextOf(stop(dir, stopInput(dir, false))), /고치기 상한.*다시하기/);
  assert.equal(stop(dir, stopInput(dir, true)).stdout, '');
  ok(dir, '보류', id, '--사유', '다음으로');
  assert.match(contextOf(stop(dir, stopInput(dir, false))), new RegExp(second));
  ok(dir, '시작', id);
  assert.match(contextOf(stop(dir, stopInput(dir, true))), /고치기 상한.*다시하기/);
  assert.equal(stop(dir, stopInput(dir, true)).stdout, '');
});

test('a lone task held and restarted is caught again', t => {
  const dir = repo(t);
  const id = startTask(dir, '혼자 일');
  assert.match(contextOf(stop(dir, stopInput(dir, false))), new RegExp(id));
  ok(dir, '보류', id, '--사유', '잠깐');
  assert.equal(stop(dir, stopInput(dir, true)).stdout, '');
  ok(dir, '시작', id);
  assert.match(contextOf(stop(dir, stopInput(dir, true))), new RegExp(id));
});

const ANSWER = '새 답 1개(Q-1 답함). 메인은 node harness/backlog.mjs 질문목록 --상태 답함(고칠것은 --상태 고칠것)으로 읽는다';
const PERMIT = ['허락', 'T-1', '지울까요', '--행동', '삭제', '--설명', '쓰지 않는 열이다', '--보기', '지운다=열이 사라진다|둔다=그대로 남는다', '--추천', '둔다', '--이유', '되돌릴 수 없다'];
const ledgerText = dir => fs.readFileSync(path.join(dir, 'harness/backlog.json'), 'utf8');

const contextOf = result => {
  assert.equal(result.status, 0, result.stderr);
  const { hookSpecificOutput: output, decision } = JSON.parse(result.stdout);
  assert.equal(decision, undefined, 'feedback, not a hook error');
  assert.equal(output.hookEventName, 'Stop');
  return output.additionalContext;
};

test('an unread answer is told at every stop until 질문목록 reads it, joined after the 진행중 reason', t => {
  const dir = repo(t);
  ok(dir, '추가', '일');
  ok(dir, ...PERMIT);
  ok(dir, '답', 'Q-1', '둔다');
  const before = ledgerText(dir);
  assert.equal(contextOf(stop(dir, stopInput(dir, false))), ANSWER, 'told with no 진행중 task');
  assert.equal(contextOf(stop(dir, stopInput(dir, false))), ANSWER, 'the hook does not clear the mark');
  assert.equal(ledgerText(dir), before, 'the hook only reads the ledger');

  const id = startTask(dir, '둘');
  const lines = contextOf(stop(dir, stopInput(dir, false))).split('\n');
  assert.match(lines[0], new RegExp(`^진행중 작업: ${id}\\. .*왜 멈추는지 짧게 설명`));
  assert.equal(lines.at(-1), ANSWER);
  assert.equal(contextOf(stop(dir, stopInput(dir, true))), ANSWER, 'unread answers survive repeated task sets');

  ok(dir, '질문목록', '--상태', '답함');
  assert.equal(stop(dir, stopInput(dir, false)).stdout, '', 'the task set has not changed and the answer was read');
});

test('once read with no 진행중 task the stop is silent again', t => {
  const dir = repo(t);
  ok(dir, '추가', '일');
  ok(dir, ...PERMIT);
  ok(dir, '답', 'Q-1', '둔다');
  ok(dir, '질문목록', '--상태', '답함');
  const result = stop(dir, stopInput(dir, false));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
});

test('a ledger that cannot be read is not swallowed: it fails with a code other than 2, which does not hold the stop', t => {
  const dir = repo(t);
  fs.writeFileSync(path.join(dir, 'harness/backlog.json'), '{ broken');
  const result = stop(dir, stopInput(dir, false));
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /harness\/backlog\.json을 읽을 수 없다/);
});

test('the guard refuses AI edits to harness/stop.mjs', t => {
  const dir = fs.realpathSync(repo(t));
  const config = path.join(dir, 'harness/config.json');
  fs.writeFileSync(config, JSON.stringify({ ...JSON.parse(fs.readFileSync(config, 'utf8')), kinds: { code: { files: ['src/**'], maxFileLines: 300 } } }));
  startTask(dir, '하나');
  const input = { cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(dir, 'harness/stop.mjs') } };
  const result = spawnSync(process.execPath, [path.join(dir, 'harness/guard.mjs'), '--hook'], { cwd: dir, input: JSON.stringify(input), encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /harness\/stop\.mjs은\(는\) 검사 설정/);
});

function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-stop-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

const install = (dir, ...args) => {
  const result = spawnSync(process.execPath, [installer, dir, '--apply', ...args], { encoding: 'utf8', env });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};

const stopHooks = dir => JSON.parse(fs.readFileSync(path.join(dir, '.claude/settings.json'), 'utf8')).hooks.Stop;

test('the installer adds the Stop hook once with the ledger, and not without it', t => {
  const dir = project(t);
  install(dir);
  assert.deepEqual(stopHooks(dir), [{ hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/harness/stop.mjs"' }] }]);
  assert.ok(fs.existsSync(path.join(dir, 'harness/stop.mjs')));
  assert.doesNotMatch(install(dir), /\[고침\] \.claude\/settings\.json/);
  assert.equal(stopHooks(dir).length, 1, 'running again does not add another');

  const without = project(t);
  install(without, '--without=backlog');
  assert.equal(stopHooks(without), undefined, 'no ledger, no 진행중 task to explain');
  assert.ok(!fs.existsSync(path.join(without, 'harness/stop.mjs')));
});
