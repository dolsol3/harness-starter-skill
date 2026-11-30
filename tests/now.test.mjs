import test from 'node:test';
import assert from 'node:assert/strict';
import { nextAction } from '../templates/harness/mullebanga-next.mjs';

const task = (번호, 상태, fields = {}) => ({ 번호, 상태, 영역: [`src/${번호}`], 선행: [], ...fields });
const stopped = (작업, 설명 = '고치기 상한\n자세한 내용') => ({ 작업, 제목: '물레방아 멈춤(고치기)', 설명 });
const question = (작업, 상태 = '대기') => ({ 번호: 'Q-1', 작업, 상태 });

function check(작업, 처리함, 질문, expected) {
  const book = { 작업, 처리함, 질문 };
  const before = structuredClone(book);
  const actual = nextAction(book);
  assert.deepEqual(book, before, '판정은 일감 목록을 바꾸지 않는다');
  if (expected === null) assert.equal(actual, null);
  else {
    assert.equal(actual.kind, expected.kind);
    assert.equal(actual.id, expected.id);
    assert.match(actual.text, new RegExp(expected.id));
  }
  return actual;
}

test('마지막 기록이 멈춤인 진행중은 설명 첫 줄과 재작업 안내를 낸다', () => {
  const result = check([task('T-1', '진행중')], [stopped('T-1')], [], { kind: '멈춤', id: 'T-1' });
  assert.match(result.text, /고치기 상한/);
  assert.doesNotMatch(result.text, /자세한 내용/);
  assert.match(result.text, /원인을 보고 다시하기, 또 막히면 보류/);
});

test('다른 작업의 뒤 기록은 멈춤 판정을 지우지 않는다', () => {
  check([task('T-1', '진행중')], [stopped('T-1'), { 작업: 'T-2', 제목: '다른 결정' }], [], { kind: '멈춤', id: 'T-1' });
});

test('멈춤 뒤 재개한 진행중 작업은 이전 멈춤을 무시하고 새 멈춤은 다시 알린다', () => {
  const records = [stopped('T-1'), { 작업: 'T-1', 제목: '물레방아 재개' }];
  check([task('T-1', '진행중')], records, [], null);
  check([task('T-1', '진행중')], [...records, stopped('T-1')], [], { kind: '멈춤', id: 'T-1' });
});

test('멈춤 뒤 같은 작업의 다른 기록이 있거나 기록이 없으면 할 일이 없다', () => {
  check([task('T-1', '진행중')], [stopped('T-1'), { 작업: 'T-1', 제목: '계속 진행' }], [], null);
  check([task('T-1', '진행중')], [], [], null);
});

test('멈춘 작업은 번호순으로 고르고 올림과 시작보다 앞선다', () => {
  check([task('T-10', '진행중'), task('T-2', '진행중'), task('T-3', '올림'), task('T-4', '할일')],
    [stopped('T-2'), stopped('T-10')], [], { kind: '멈춤', id: 'T-2' });
});

test('진행중이 아닌 작업의 멈춤 기록은 무시한다', () => {
  check([task('T-1', '보류')], [stopped('T-1')], [], null);
});

test('올림은 첫 작업을 고르고 시작과 질문 대기보다 앞선다', () => {
  check([task('T-1', '올림')], [], [], { kind: '올림', id: 'T-1' });
  check([task('T-2', '올림'), task('T-1', '올림'), task('T-3', '할일')], [], [question('T-4')], { kind: '올림', id: 'T-2' });
});

test('시작은 ready의 선행을 많이 막는 첫 작업이고 질문 대기보다 앞선다', () => {
  check([task('T-1', '할일'), task('T-2', '할일'), task('T-3', '할일', { 선행: ['T-2'] })],
    [], [question('T-4')], { kind: '시작', id: 'T-2' });
});

test('선행 미완료나 진행중 작업과 영역 충돌 또는 빈 영역이면 시작하지 않는다', () => {
  check([task('T-1', '보류'), task('T-2', '할일', { 선행: ['T-1'] })], [], [], null);
  check([task('T-1', '진행중', { 영역: ['src'] }), task('T-2', '할일')], [], [], null);
  check([task('T-1', '할일', { 영역: [] })], [], [], null);
});

test('선행이 완료된 할일은 시작할 수 있다', () => {
  check([task('T-1', '완료'), task('T-2', '할일', { 선행: ['T-1'] })], [], [], { kind: '시작', id: 'T-2' });
});

test('답을 기다리는 질문만 있거나 질문이 할일을 막으면 기다리기다', () => {
  check([], [], [question('T-1')], { kind: '기다리기', id: 'T-1' });
  check([task('T-1', '할일')], [], [question('T-1')], { kind: '기다리기', id: 'T-1' });
});

test('답을 기다리는 질문이 있는 작업은 멈춤·올림 판정에서 건너뛴다', () => {
  check([task('T-1', '진행중'), task('T-2', '할일')], [stopped('T-1')], [question('T-1')], { kind: '시작', id: 'T-2' });
  check([task('T-1', '올림')], [], [question('T-1')], { kind: '기다리기', id: 'T-1' });
});

test('빈 목록이나 답함 질문만 있으면 할 일이 없다', () => {
  check([], [], [], null);
  check([], [], [question('T-1', '답함')], null);
});
