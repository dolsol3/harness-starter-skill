import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, stoppedAt } from './run-fixture.mjs';

const stages = s => s.called().filter(call => call.ph === 'start').map(call => call.stage);
const PERMIT = ['허락', 'T-1', '지울까', '--행동', '삭제', '--설명', '설명', '--보기', '예=지움|아니오=둠', '--추천', '아니오', '--이유', '이유'];
const worktreeLines = s => s.git('worktree', 'list').split('\n').length;
// 첫 실행은 올림 증거 부족으로 멈추고, 다시 돌리면 증거가 나온다.
const evidenceLater = [{ payload: { unconfirmed: ['실행 못 함'] } }, {}];

test('이어 가기: 커밋 뒤 멈춘 작업을 다시 돌리면 할 일 적기·만들기 없이 같은 브랜치에서 올린다', async t => {
  const s = setup(t);
  s.scenario({ 'T-1': { review: evidenceLater } });
  const [first] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  stoppedAt(first, '증거 부족');
  const before = s.git('rev-list', '--count', 'main..ai/T-1');
  const afterFirst = stages(s).length;
  const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  assert.deepEqual([task.raised, task.resumed, task.spec], [true, true, null]);
  assert.deepEqual(stages(s).slice(afterFirst).sort(), ['other', 'review']);
  assert.equal(s.git('branch', '--list', 'ai/*').split('\n').length, 1);
  assert.equal(s.git('rev-list', '--count', 'main..ai/T-1'), before);
  assert.equal(task.commit, first.commit);
});

test('이어 가기: 확인 실패로 커밋 없이 남은 변경은 만들기 없이 고치기로 이어 통과시킨다', async t => {
  const s = setup(t);
  s.scenario({ 'T-1': { build: [{ write: { 'impl.txt': 'impl\n', FAIL: 'x' } }], fix: [{}, {}, {}, { write: { FAIL: null } }] } });
  const [first] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  assert.deepEqual([first.stopped, first.fixes, first.commit, first.checkPassed], [true, 3, null, false]);
  const ciLines = () => fs.readFileSync(`${s.calls}.ci`, 'utf8').split('\n').filter(Boolean);
  const seen = ciLines().length;
  const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  assert.deepEqual([task.raised, task.resumed, task.fixes], [true, true, 1]);
  assert.equal(stages(s).filter(stage => stage === 'build').length, 1);
  assert.ok(ciLines()[seen].includes('impl.txt'), ciLines()[seen]);
  assert.equal(s.git('rev-list', '--count', 'main..ai/T-1'), '1');
  assert.match(s.git('log', '-1', '--format=%s', 'ai/T-1'), /^T-1: 고쳤다$/);
});

test('이어 가기: 변경을 확인 명령이 통과하면 만들기 없이 코드가 커밋한다', async t => {
  const s = setup(t);
  s.scenario({ 'T-1': { build: [{ write: { 'impl.txt': 'impl\n', FAIL: 'x' } }] } });
  const [first] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  assert.equal(first.fixes, 3);
  fs.rmSync(path.join(s.dir, '.claude/worktrees/T-1/FAIL'));
  const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  assert.deepEqual([task.raised, task.resumed], [true, true]);
  assert.equal(s.git('log', '-1', '--format=%s', 'ai/T-1'), 'T-1: 앞서 멈춘 작업을 이어 간다');
  assert.equal(stages(s).filter(stage => stage === 'build').length, 1);
});

test('이어 가기: 확인 명령이 만든 변경도 커밋해 검사한 상태 그대로 올린다', async t => {
  const s = setup(t, { checkLine: "- 확인 명령: `node -e \"require('fs').appendFileSync('impl.txt', 'check\\\\n')\"`" });
  s.scenario({ 'T-1': { review: evidenceLater } });
  const [first] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  stoppedAt(first, '증거 부족');
  const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  assert.deepEqual([task.raised, task.resumed], [true, true]);
  assert.notEqual(task.commit, first.commit);
  assert.equal(task.commit, s.git('rev-parse', 'ai/T-1'));
  assert.equal(s.gitIn(task.worktree, 'status', '--porcelain'), '');
});

test('이어 가기: 아직 한 일이 없으면 새 워크트리 없이 같은 워크트리에서 만들기를 부른다', async t => {
  const s = setup(t);
  s.scenario({ 'T-1': { build: [{ write: {} }, {}] } });
  const [first] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  stoppedAt(first, '만들기', '바뀐 파일이 없다');
  const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  assert.deepEqual([task.raised, task.resumed], [true, true]);
  assert.equal(stages(s).filter(stage => stage === 'build').length, 2);
  assert.equal(fs.realpathSync(task.worktree), fs.realpathSync(path.join(s.dir, '.claude/worktrees/T-1')));
  assert.equal(worktreeLines(s), 2);
});

test('이어 가기: 할 일 적기를 다시 부르지 않아 기록이 겹치지 않는다', async t => {
  const s = setup(t, { bareSpec: true });
  const asks = [{ kind: '기록', title: '이름을 정했다', option: '', description: '설명', choices: '', recommend: '', reason: '이유' }];
  s.scenario({ 'T-1': { spec: [{ payload: { outcome: '썼음', asks, specText: '## 끝 기준\n\n1. 된다\n' } }], review: evidenceLater } });
  stoppedAt((await s.run(['--도구', 'codex', 'T-1'])).json[0], '증거 부족');
  const records = () => JSON.parse(fs.readFileSync(path.join(s.dir, 'harness/backlog.json'), 'utf8')).처리함;
  const before = records();
  assert.equal(before.filter(record => record.제목 === '이름을 정했다').length, 1);
  assert.equal(before.filter(record => record.제목.startsWith('물레방아 멈춤(올림):')).length, 1);
  assert.equal(before.length, 3);
  assert.equal((await s.run(['--도구', 'codex', 'T-1'])).json[0].raised, true);
  assert.deepEqual(records().slice(0, -1), before);
  assert.equal(records().at(-1).제목, '물레방아 재개');
  assert.equal(stages(s).filter(stage => stage === 'spec').length, 1);
});

test('재개 기록: 브랜치가 없어도 이전 멈춤 뒤 도구를 부르기 전에 재개를 남긴다', async t => {
  const s = setup(t);
  s.ledger('기록', 'T-1', '물레방아 멈춤(할 일 적기): 실패', '--설명', '실패', '--이유', '시험');
  s.scenario({ 'T-1': { spec: [{ ledger: { cwd: s.dir, args: ['기록', 'T-1', '할 일 적기 시작', '--설명', '도구 호출됨', '--이유', '시험'] } }] } });
  assert.equal((await s.run(['--도구', 'codex', 'T-1'])).json[0].raised, true);
  const records = JSON.parse(fs.readFileSync(path.join(s.dir, 'harness/backlog.json'), 'utf8')).처리함;
  assert.deepEqual(records.map(record => record.제목), ['물레방아 멈춤(할 일 적기): 실패', '물레방아 재개', '할 일 적기 시작']);
});

test('재개 기록: 저장하지 못하면 도구를 부르지 않고 실패를 알린다', async t => {
  const s = setup(t);
  const file = path.join(s.dir, 'harness/backlog.mjs');
  const source = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, source.replace('\n', '\nif (process.argv[2] === "기록" && process.argv[4] === "물레방아 재개") { console.error("재개 저장 실패 시험"); process.exit(1); }\n'));
  stoppedAt((await s.run(['--도구', 'codex', 'T-1'])).json[0], '재개 기록 실패: 재개 저장 실패 시험');
  assert.deepEqual(stages(s), []);
  const records = JSON.parse(fs.readFileSync(path.join(s.dir, 'harness/backlog.json'), 'utf8')).처리함;
  assert.equal(records.length, 1);
  assert.match(records[0].제목, /^물레방아 멈춤/);
});

test('이어 가기: 사람이 올린 허락 질문이 대기 중이면 브랜치와 작업 폴더를 건드리지 않고 멈춘다', async t => {
  const s = setup(t);
  s.scenario({ 'T-1': { review: evidenceLater } });
  stoppedAt((await s.run(['--도구', 'codex', 'T-1'])).json[0], '증거 부족');
  const head = s.git('rev-parse', 'ai/T-1');
  fs.writeFileSync(path.join(s.dir, '.claude/worktrees/T-1/untracked.txt'), 'keep\n');
  s.ledger(...PERMIT);
  const afterFirst = stages(s).length;
  stoppedAt((await s.run(['--도구', 'codex', 'T-1'])).json[0], '답을 기다리는 허락 질문이 있어 쓰기 전에 멈춤');
  assert.equal(stages(s).length, afterFirst);
  assert.equal(s.git('rev-parse', 'ai/T-1'), head);
  assert.equal(fs.readFileSync(path.join(s.dir, '.claude/worktrees/T-1/untracked.txt'), 'utf8'), 'keep\n');
});

test('이어 가기: 워크트리 폴더만 지워졌으면 같은 브랜치로 다시 열어 이어 간다', async t => {
  const s = setup(t);
  s.scenario({ 'T-1': { review: evidenceLater } });
  const [first] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  s.git('worktree', 'remove', '--force', first.worktree);
  const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  assert.deepEqual([task.raised, task.resumed, task.branches], [true, true, ['ai/T-1']]);
  assert.ok(fs.statSync(task.worktree).isDirectory());
  assert.equal(worktreeLines(s), 2);
});

test('이어 가기·다시하기: 보존되거나 재선정된 작업 모델·깊이가 만들기·고치기에 그대로 반영된다', async t => {
  const s = setup(t);
  s.rewrite(book => { Object.assign(book.작업[0], { 모델: 'gpt-6.1-terra', 깊이: 'low' }); });
  s.scenario({ 'T-1': { build: [{ write: { 'impl.txt': 'impl\n', FAIL: 'x' } }], fix: [{}, {}, {}, { write: { FAIL: null } }] } });
  await s.run(['--도구', 'codex', 'T-1']);
  const [resumed] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  assert.equal(resumed.raised, true);
  const fixCalls = () => s.called().filter(c => c.ph === 'start' && c.stage === 'fix');
  assert.ok(fixCalls().at(-1).args.includes('gpt-6.1-terra'));
  assert.ok(fixCalls().at(-1).args.includes('model_reasoning_effort="low"'));

  s.ledger('다시하기', 'T-1', '--사유', '구조 재검토', '--모델', 'gpt-6.1-sol', '--깊이', 'high');
  s.scenario({ 'T-1': { spec: [{ payload: { outcome: '건너뜀', rejectedCommit: resumed.commit, rejectedReason: '구조 재검토' } }], build: [{ write: { 'impl.txt': 'rebuilt\n' } }] } });
  const [rebuilt] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  assert.equal(rebuilt.raised, true);
  const lastBuild = s.called().filter(c => c.ph === 'start' && c.stage === 'build').at(-1);
  assert.ok(lastBuild.args.includes('gpt-6.1-sol'));
  assert.ok(lastBuild.args.includes('model_reasoning_effort="high"'));
});
