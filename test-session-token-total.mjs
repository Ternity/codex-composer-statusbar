import assert from 'node:assert/strict';
import { observeTurn, sessionTokenTotal } from './turn-metrics.mjs';

const thread = 'a';
const part = () => ({rolloutThreadId: thread, timeline: new Map()});
const use = (state, id, total, checkpoint, threadId = thread) => observeTurn(state, {
  type: 'token_usage_record',
  payload: {thread_id: threadId, turn_id: 'one', response_id: id, usage: {total_tokens: total}, thread_token_usage: {total_tokens: checkpoint}}
});
const legacy = (state, total) => observeTurn(state, {
  type: 'event_msg', payload: {type: 'token_count', info: {total_token_usage: {total_tokens: total}}}
});
const first = part(), resumed = part();
use(first, 'one', 100, 100);
legacy(first, 110);
use(resumed, 'two', 70, 170);
legacy(resumed, 180);
use(resumed, 'child', 1000, 1000, 'b');
assert.equal(sessionTokenTotal([first, resumed]), 170);
assert.equal(sessionTokenTotal([first, resumed, part()]), 170);
const old = part();
legacy(old, 55);
assert.equal(sessionTokenTotal([old]), 55);
const fallback = part(), continuation = part();
use(fallback, 'one', 100);
use(continuation, 'one', 100);
use(continuation, 'two', 70);
use(continuation, 'child', 1000, undefined, 'b');
assert.equal(sessionTokenTotal([fallback, continuation]), 170);
assert.equal(sessionTokenTotal([part()]), null);
console.log('PASS: thread snapshots, legacy fallback, response deduplication, child isolation');
