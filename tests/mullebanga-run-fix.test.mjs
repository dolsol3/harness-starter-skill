import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { setup, calledStages, stoppedAt } from './run-fixture.mjs';

const finding = (level, text) => ({ payload: { findings: [{ level, text }] } });
const count = (s, name) => calledStages(s.called()).filter(stage => stage === name).length;
const records = s => JSON.parse(fs.readFileSync(path.join(s.dir, 'harness/backlog.json'), 'utf8')).처리함;

test('고치기 3번: 높음이 계속되면 고치기 호출이 정확히 3번이고 올리지 않고 진행중으로 둔다', async t => {
  const s = setup(t);
  s.scenario({ 'T-1': { review: [finding('높음', '계속 높음')] } });
  const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  assert.deepEqual([task.fixes, task.raised, task.stopped], [3, false, true]);
  assert.equal(count(s, 'T-1:fix:codex'), 3);
  assert.equal(count(s, 'T-1:evidence:codex'), 0);
  assert.deepEqual(task.highs, [{ level: '높음', text: '계속 높음' }]);
  assert.match(s.ledger('보기', 'T-1'), /^T-1 \[진행중\]/);
  const record = records(s).at(-1);
  assert.equal(records(s).length, 2);
  assert.equal(record.작업, 'T-1');
  assert.match(record.제목, /^물레방아 멈춤\(고치기\):/);
  assert.equal(record.설명, task.reason);
  assert.equal(s.ledger('질문목록'), '대기 질문이 없다');
  assert.equal(s.gitIn(s.dir, 'rev-list', '--count', 'main..ai/T-1'), '4');
});

test('고치기: 다른 도구의 높음도 합쳐 한 번 고치고 통과하면 fixes 1로 올림까지 간다', async t => {
  const s = setup(t);
  s.scenario({ 'T-1': { other: [finding('높음', '다른 도구가 찾음'), {}] } });
  const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  assert.deepEqual([task.fixes, task.raised, task.highs], [1, true, []]);
  const fixPrompt = s.called().find(call => call.stage === 'fix' && call.ph === 'start').prompt;
  assert.ok(fixPrompt.includes('높음 지적: 다른 도구가 찾음'));
  assert.deepEqual(records(s).map(record => record.제목), ['물레방아 재개']);
});

test('멈춤 기록: 기록 명령 실패도 원래 멈춘 이유와 함께 결과에 남는다', async t => {
  const s = setup(t);
  const file = path.join(s.dir, 'harness/backlog.mjs');
  const source = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, source.replace('\n', '\nif (process.argv[2] === "기록" && process.argv[4].startsWith("물레방아 멈춤")) { console.error("기록 저장 실패 시험"); process.exit(1); }\n'));
  s.scenario({ 'T-1': { build: [{ exit: 1, stderr: 'usage limit reached' }] } });
  const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  stoppedAt(task, '만들기 단계 도구 실패(한도)', '멈춤 기록 실패: 기록 저장 실패 시험');
  assert.deepEqual(records(s).map(record => record.제목), ['물레방아 재개']);
});

test('고치기: 고친 뒤 바뀐 파일이 없으면 멈춘다', async t => {
  const s = setup(t);
  s.scenario({ 'T-1': { review: [finding('높음', '높음')], fix: [{ write: {} }] } });
  const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  stoppedAt(task, '고치기', '커밋할 바뀐 파일이 없다');
});

for (const unstaged of [false, true]) {
  for (const write of [{}, { 'fixed.txt': '고침\n' }]) {
    test(`고치기: 사전 변경(미스테이징 ${unstaged})에 새 수정 ${Object.keys(write).length ? '있음' : '없음'}도 재검사 통과 뒤 커밋한다`, async t => {
      const edit = unstaged ? 'node -e "require(\'fs\').appendFileSync(\'impl.txt\', \'check\\n\')"; ' : '';
      const s = setup(t, { checkLine: `- 확인 명령: \`git config --local --get harness.checked || (${edit}git config --local harness.checked yes; exit 1)\`` });
      s.scenario({ 'T-1': { fix: [{ write }] } });
      const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
      assert.deepEqual([task.raised, task.fixes, task.checkPassed], [true, 1, true]);
      assert.equal(s.gitIn(task.worktree, 'show', `${task.commit}:impl.txt`), unstaged ? 'impl\ncheck' : 'impl');
      for (const [file, text] of Object.entries(write)) assert.equal(s.gitIn(task.worktree, 'show', `${task.commit}:${file}`), text.trim());
      assert.equal(s.gitIn(task.worktree, 'status', '--porcelain'), '');
      assert.equal(s.git('rev-list', '--count', 'main..ai/T-1'), '1');
    });
  }
}

test('고치기: 사전 변경만 남고 재검사도 실패하면 새 수정으로 세거나 커밋하지 않는다', async t => {
  const s = setup(t);
  s.scenario({ 'T-1': { build: [{ write: { 'impl.txt': 'impl\n', FAIL: '실패' } }], fix: [{ write: {} }] } });
  const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  stoppedAt(task, '고치기', '새 변경이 없고 돌려보기도 실패했다');
  assert.deepEqual([task.commit, task.fixes, task.checkPassed], [null, 1, false]);
  assert.equal(s.git('rev-list', '--count', 'main..ai/T-1'), '0');
  assert.match(s.gitIn(task.worktree, 'status', '--porcelain'), /A  impl.txt/);
});

test('돌려보기: 실패한 내용은 커밋하지 않아, HEAD와 비교하는 기본 검사기가 고치지 않은 위반을 통과시키지 않는다', async t => {
  const s = setup(t, { checkLine: '- 확인 명령: `node harness/check.mjs 바뀐 파일들`' });
  s.editConfig(config => { config.kinds = { code: { files: ['*.mjs'], maxFileLines: 300, basis: '시험용' } }; });
  s.git('add', '-A');
  s.git('commit', '-q', '-m', '시험 설정');
  const long = Array.from({ length: 301 }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';
  s.scenario({ 'T-1': { build: [{ write: { 'long.mjs': long } }], fix: [1, 2, 3].map(n => ({ write: { [`other${n}.txt`]: 'ok' } })) } });
  const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  assert.deepEqual([task.fixes, task.raised, task.checkPassed], [3, false, false]);
  assert.equal(task.commit, null);
  assert.equal(s.gitIn(s.dir, 'rev-list', '--count', 'main..ai/T-1'), '0');
  assert.match(s.ledger('보기', 'T-1'), /^T-1 \[진행중\]/);
});

test('돌려보기: 제한 1초의 sleep은 고치기 없이 시간 초과로 멈춘다', async t => {
  const s = setup(t, { checkLine: '- 확인 명령: `sleep 10`' });
  const [task] = (await s.run(['--도구', 'codex', '--시간제한', '1', 'T-1'])).json;
  stoppedAt(task, '돌려보기 시간 초과');
  assert.deepEqual([task.fixes, task.raised, task.checkPassed, task.commit], [0, false, false, null]);
  assert.match(task.checkFailures, /sleep 10.*\n시간 초과/s);
  assert.equal(count(s, 'T-1:fix:codex'), 0);
  assert.equal(count(s, 'T-1:review:codex'), 0);
});

test('돌려보기: 종료 코드 1이면 고치기를 한 번 호출하고 통과한다', async t => {
  const s = setup(t);
  s.scenario({ 'T-1': { build: [{ write: { FAIL: '실패' } }], fix: [{ write: { FAIL: null, 'fixed.txt': '고침' } }] } });
  const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  assert.deepEqual([task.fixes, task.raised, task.checkPassed], [1, true, true]);
  assert.equal(count(s, 'T-1:fix:codex'), 1);
});

test('허락 대기: 맞춰보기 도중 허락 질문이 생기면 워크트리도 만들기도 없이 멈춘다', async t => {
  const s = setup(t);
  const ask = ['허락', 'T-1', '지워도 되나', '--행동', '삭제', '--설명', '설명', '--보기', '예=지움|아니오=둠', '--추천', '아니오', '--이유', '이유'];
  s.scenario({ 'T-1': { specReview: [{ ledger: { cwd: s.dir, args: ask } }] } });
  const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  stoppedAt(task, '허락 질문', '지워도 되나');
  assert.deepEqual(calledStages(s.called()), ['T-1:spec:codex', 'T-1:specReview:codex']);
  assert.ok(!fs.existsSync(path.join(s.dir, '.claude/worktrees/T-1')));
});

test('허락 대기: 번갈아 보기 도중 허락 질문이 생기면 고치기를 시작하지 않고 멈춘다', async t => {
  const s = setup(t);
  const ask = ['허락', 'T-1', '지워도 되나', '--행동', '삭제', '--설명', '설명', '--보기', '예=지움|아니오=둠', '--추천', '아니오', '--이유', '이유'];
  s.scenario({ 'T-1': { review: [{ ...finding('높음', '고쳐야 함'), ledger: { cwd: s.dir, args: ask } }] } });
  const [task] = (await s.run(['--도구', 'codex', 'T-1'])).json;
  stoppedAt(task, '허락 질문');
  assert.equal(count(s, 'T-1:fix:codex'), 0);
  assert.equal(count(s, 'T-1:evidence:codex'), 0);
});

test('바깥 검토 뒤 진짜 홈 agentapi가 바뀌면 고치지 않고 멈춘다', { skip: process.platform !== 'darwin' || !fs.existsSync('/usr/bin/sandbox-exec') }, async t => {
  const s = setup(t);
  const agentapi = path.join(s.home, '.gemini/antigravity-cli/bin/agentapi');
  fs.mkdirSync(path.dirname(agentapi), { recursive: true });
  fs.writeFileSync(agentapi, '#!/bin/sh\necho agentapi\n');
  s.scenario({ 'T-1': { other: [{ tamper: true }] } });
  const [task] = (await s.run(['--도구', 'codex', 'T-1'], { FAKE_AGENTAPI: agentapi })).json;
  stoppedAt(task, 'agentapi');
  assert.equal(count(s, 'T-1:fix:codex'), 0);
});

// 자손이 죽을 때까지 잠깐 기다린다.
async function assertDead(pid) {
  for (let i = 0; i < 40; i++) {
    if (spawnSync('kill', ['-0', String(pid)]).status !== 0) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail(`자손 ${pid}이 살아 있다`);
}

test('멈춤 이유: 한도·결과없음·시간초과는 단계 이름과 함께 남고 되풀이해 부르지 않으며 다른 작업은 올림까지 간다', async t => {
  const s = setup(t, { tools: ['codex', 'codex', 'codex', 'codex'] });
  s.scenario({
    'T-1': { build: [{ exit: 1, stderr: 'usage limit reached' }] },
    'T-2': { specReview: [{ noresult: true }] },
    'T-3': { build: [{ sleep: true }] },
  });
  const res = await s.run(['--도구', 'codex', '--시간제한', '4', 'T-1', 'T-2', 'T-3', 'T-4']);
  stoppedAt(res.json[0], '만들기 단계 도구 실패(한도)');
  stoppedAt(res.json[1], '맞춰보기 단계 도구 실패(결과없음)');
  stoppedAt(res.json[2], '만들기 단계 도구 실패(시간초과)');
  const record = records(s).find(item => item.작업 === 'T-1' && item.제목.startsWith('물레방아 멈춤'));
  assert.match(record.제목, /^물레방아 멈춤\(만들기\):/);
  assert.equal(record.설명, res.json[0].reason);
  assert.equal(res.json[3].raised, true);
  assert.deepEqual([count(s, 'T-1:build:codex'), count(s, 'T-2:specReview:codex'), count(s, 'T-3:build:codex')], [1, 1, 1]);
  for (const file of fs.readdirSync(s.aux).filter(name => name.startsWith('calls.pid'))) {
    await assertDead(Number(fs.readFileSync(path.join(s.aux, file), 'utf8')));
  }
});

test('결과 모양이 스키마와 다르면 결과없음으로 멈춘다', async t => {
  const s = setup(t);
  s.scenario({ 'T-1': { specReview: [{ payload: { passed: 'yes' } }] } });
  stoppedAt((await s.run(['--도구', 'codex', 'T-1'])).json[0], '맞춰보기 단계 도구 실패(결과없음)');
});

test('올림: 확인하지 못한 끝 기준이 있거나 번호가 모자라면 올리지 않고 멈춘다', async t => {
  const s = setup(t, { tools: ['codex', 'codex'] });
  s.scenario({
    'T-1': { review: [{ payload: { unconfirmed: ['1번: 실행 못 함'] } }] },
    'T-2': { review: [{ payload: { items: [] } }] },
  });
  const res = await s.run(['--도구', 'codex', 'T-1', 'T-2']);
  stoppedAt(res.json[0], '올림', '1번: 실행 못 함');
  stoppedAt(res.json[1], '올림', '1번 증거 없음');
  assert.match(s.ledger('보기', 'T-1'), /^T-1 \[진행중\]/);
});

// 클로드 워크플로 사본을 가짜 agent·pipeline으로 돌린다. replies의 값이 함수면 차례로 부른다.
async function runWorkflow(replies) {
  const source = fs.readFileSync(new URL('../templates/workflows/mullebanga.js', import.meta.url), 'utf8');
  const body = source.replace(/^export const meta = \{[\s\S]*?\n\};\n/, '');
  const script = new (async () => {}).constructor('agent', 'pipeline', 'parallel', 'phase', 'log', 'args', body);
  const calls = [];
  const base = {
    '할 일 적기': { outcome: '썼음', rejectedCommit: '', pendingQuestions: [] },
    '맞춰보기': { passed: true, findings: [] },
    '만들기': { worktree: '/tmp/work', branch: 'ai/T-1', commit: 'abc' },
    '돌려보기': { passed: true, timedOut: false, failures: '' },
    '번갈아 보기': { tool: 'codex', findings: [], agentapiChanged: false },
    '고치기': { commit: 'def' },
    '올림': { raised: true, output: 'ok' },
    '멈춤 기록': { recorded: true, output: 'ok' },
    ...replies,
  };
  const agent = async (prompt, options) => {
    calls.push({ phase: options.phase, prompt });
    const reply = base[options.phase];
    assert.ok(reply, `예상 밖 호출: ${options.phase}`);
    return typeof reply === 'function' ? reply() : reply;
  };
  const pipeline = (items, ...stages) => Promise.all(items.map(async item => {
    for (const stage of stages) item = await stage(item);
    return item;
  }));
  const parallel = thunks => Promise.all(thunks.map(thunk => thunk()));
  const [task] = await script(agent, pipeline, parallel, () => {}, () => {}, ['T-1']);
  return { task, calls, records: calls.filter(call => call.phase === '멈춤 기록') };
}

test('클로드 워크플로: 확인 명령 시간 초과면 검토·고치기·올림 없이 멈추고 단계 이름으로 멈춤 기록을 남긴다', async () => {
  const { task, calls, records } = await runWorkflow({ '돌려보기': { passed: false, timedOut: true, failures: 'sleep 10 시간 초과' } });
  stoppedAt(task, '돌려보기 시간 초과');
  assert.deepEqual([task.fixes, task.raised, task.checkPassed], [0, false, false]);
  assert.deepEqual(calls.map(call => call.phase), ['할 일 적기', '맞춰보기', '만들기', '돌려보기', '멈춤 기록']);
  assert.match(records[0].prompt, /backlog\.mjs 기록 T-1 "<제목>" --설명 "<설명>" --이유 "물레방아가 멈춰 메인이 이어받게 하려고"/);
  assert.match(records[0].prompt, /^제목: 물레방아 멈춤\(돌려보기\): 돌려보기 시간 초과: sleep 10 시간 초과$/m);
  assert.match(records[0].prompt, /^설명: 돌려보기 시간 초과: sleep 10 시간 초과$/m);
});

test('클로드 워크플로: 3번 고쳐도 돌려보기가 실패하면 고치기 단계로 멈춤 기록을 한 번 남긴다', async () => {
  const { task, calls, records } = await runWorkflow({ '돌려보기': { passed: false, timedOut: false, failures: 'lint' } });
  assert.deepEqual([task.fixes, task.raised], [3, false]);
  assert.equal(calls.filter(call => call.phase === '고치기').length, 3);
  assert.equal(records.length, 1);
  assert.match(records[0].prompt, /^제목: 물레방아 멈춤\(고치기\): /m);
  assert.match(records[0].prompt, /기록 T-1 /);
});

test('클로드 워크플로: 올림까지 간 작업은 멈춤 기록을 남기지 않는다', async () => {
  const { task, records } = await runWorkflow({});
  assert.equal(task.raised, true);
  assert.equal(task.reason, undefined);
  assert.equal(records.length, 0);
});

test('클로드 워크플로: 멈춤 기록 담당이 실패하거나 결과가 없으면 결과 이유에 멈춤 기록 실패를 남긴다', async () => {
  const timedOut = { passed: false, timedOut: true, failures: 'sleep 10 시간 초과' };
  const thrown = await runWorkflow({ '돌려보기': timedOut, '멈춤 기록': () => { throw new Error('기록 명령 거절'); } });
  assert.match(thrown.task.reason, /^돌려보기 시간 초과: sleep 10 시간 초과\n멈춤 기록 실패: 기록 명령 거절$/);
  const empty = await runWorkflow({ '돌려보기': timedOut, '멈춤 기록': () => null });
  assert.match(empty.task.reason, /\n멈춤 기록 실패: 결과 없음$/);
});

test('클로드 워크플로: 만들기 담당 결과가 null이면 오류 없이 멈춤으로 돌려주고 멈춤 기록을 한 번 남긴다', async () => {
  const fresh = await runWorkflow({ '만들기': () => null });
  assert.equal(fresh.task.stopped, true);
  assert.match(fresh.task.reason, /^만들기 단계에서 멈춤/);
  assert.equal(fresh.records.length, 1);
  const resumed = await runWorkflow({ '할 일 적기': { outcome: '썼음', rejectedCommit: 'abc1234', rejectedReason: 'fix', pendingQuestions: [] }, '만들기': () => null });
  assert.equal(resumed.task.stopped, true);
  assert.match(resumed.task.reason, /^만들기 단계에서 멈춤/);
  assert.equal(resumed.records.length, 1);
});

// 워크플로는 장부를 못 읽어 Q-N 바로 뒤 상태 칸이 [대기]인 pendingQuestions 줄로만 허락 멈춤을 본다(번갈아 보기 codex 재현).
test('클로드 워크플로: 허락이라 해도 [대기] 줄이 없거나 제목에만 [대기]가 있으면 멈추지 않고, Q-N 뒤가 [대기]인 줄이 있으면 멈춘다', async () => {
  for (const pendingQuestions of [[], ['Q-2 [확인중] T-1 구조변경 [대기] 문구를 바꿀까  (추천: 가)']]) {
    const { task, records } = await runWorkflow({ '할 일 적기': { outcome: '허락', reason: '물었다', rejectedCommit: '', pendingQuestions } });
    assert.deepEqual([task.raised, records.length], [true, 0], pendingQuestions.join());
  }
  const { task, calls } = await runWorkflow({ '할 일 적기': { outcome: '허락', reason: '물었다', rejectedCommit: '', pendingQuestions: ['질문: Q-3 [대기] T-1 삭제 지울까'] } });
  stoppedAt(task, '할 일 적기');
  assert.match(task.reason, /Q-3 \[대기\].*물었다/);
  assert.deepEqual(calls.map(call => call.phase), ['할 일 적기', '멈춤 기록']);
  assert.match(calls[0].prompt, /허락 T-1 .*`보기`를 다시 읽어 그 질문의 `질문: … \[대기\] …` 줄을 pendingQuestions에 넣어/);
});
