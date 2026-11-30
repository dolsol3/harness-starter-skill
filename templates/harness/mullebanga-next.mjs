import { openQuestions, ready } from './ledger.mjs';

export function nextAction(book) {
  // 답을 기다리는 작업은 메인이 할 일이 없어서 고르면 다른 작업의 시작을 가린다.
  const actionable = book.작업.filter(task => !openQuestions(book, task.번호).length);
  const running = actionable.filter(task => task.상태 === '진행중')
    .sort((a, b) => a.번호.localeCompare(b.번호, 'en', { numeric: true }));
  for (const task of running) {
    const last = book.처리함.findLast(item => item.작업 === task.번호);
    if (last?.제목.startsWith('물레방아 멈춤')) {
      return { kind: '멈춤', id: task.번호, text: `${task.번호}: ${last.설명.split(/\r?\n/)[0]}. 원인을 보고 다시하기, 또 막히면 보류` };
    }
  }
  const submitted = actionable.find(task => task.상태 === '올림');
  if (submitted) return { kind: '올림', id: submitted.번호, text: `${submitted.번호}: 병합·완료 대기` };
  const start = ready(book).group[0]?.task;
  if (start) return { kind: '시작', id: start.번호, text: `${start.번호}: 시작·물레방아` };
  const waiting = book.질문.find(question => question.상태 === '대기');
  if (waiting) return { kind: '기다리기', id: waiting.작업, text: `${waiting.작업}: 질문 ${waiting.번호} 답을 기다리기` };
  return null;
}
