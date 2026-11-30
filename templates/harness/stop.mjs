#!/usr/bin/env node
// 멈출 때 다음 할 일을 알려 이어 간다. 지난번 붙잡을 때와 번호·상태 묶음이 같으면 놓아 반복을 막는다.
// 새 답 표시는 지우지 않아 질문목록으로 읽을 때까지 멈출 때마다 알린다.
// 출력은 hookSpecificOutput.additionalContext다. 공식 문서(code.claude.com/docs/en/hooks, 2026-10-12 조회)에서
// Stop도 이 칸으로 대화를 이어 가고, decision: "block"과 달리 훅 오류로 보이지 않는다.
// Codex는 turn_id로 구분하고 decision·reason을 쓴다.
// 일감 목록을 읽지 못하면 예외를 그대로 올린다. 종료 코드 1은 막지 않는 오류라 멈춤을 붙잡지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import * as ledger from './ledger.mjs';
import * as questions from './questions.mjs';
import { nextAction } from './mullebanga-next.mjs';

const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const codex = input.hook_event_name === 'Stop' && typeof input.turn_id === 'string';
const root = ledger.mainRoot();
const book = ledger.load(root);
const stateFile = path.join(root, '.git/harness-stop.json');
const state = JSON.stringify(book.작업.map(task => [task.번호, task.상태]).sort(([a], [b]) => a.localeCompare(b)));
const unchanged = fs.existsSync(stateFile) && fs.readFileSync(stateFile, 'utf8') === state;
const ids = book.작업.filter(task => task.상태 === '진행중').map(task => task.번호).join(', ');
const lines = [];
if (!unchanged) {
  if (ids) lines.push(`진행중 작업: ${ids}. 멈추기 전에 왜 멈추는지 짧게 설명한다(끝났는지, 질문을 기다리는지, 막혔는지).`);
  const next = nextAction(book);
  if (next) lines.push(`지금 할 일: ${next.text}. 메인은 이 안내에 따라 이어 간다.`);
  fs.writeFileSync(stateFile, state);
}
lines.push(...questions.answerNotice(book));
if (lines.length) {
  const reason = lines.join('\n');
  const output = codex ? { decision: 'block', reason } : { hookSpecificOutput: { hookEventName: 'Stop', additionalContext: reason } };
  console.log(JSON.stringify(output));
}
