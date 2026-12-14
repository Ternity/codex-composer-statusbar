import assert from 'node:assert/strict';
import test from 'node:test';
import { observeTurn, summarizeTurns } from './turn-metrics.mjs';

const state = () => ({ rolloutThreadId: 'selected', timeline: new Map() });
function feed(s, type, fields = {}) {
  const timestamp = '2026-12-14T00:00:00Z';
  observeTurn(s, { timestamp, type: 'event_msg', payload: { type, turn_id: 'turn', ...fields } });
}
function item(s, id, type, start, end, tokens) {
  feed(s, 'item_completed', { item: { id, type }, started_at_ms: start, completed_at_ms: end, content_token_count: tokens });
}
function usage(s, id, output, owner = 'selected') {
  feed(s, 'token_usage_record', { response_id: id, thread_id: owner, usage: { output_tokens: output } });
}

test('provider fallback uses request usage and unions generation intervals, excluding tools', () => {
  const s = state();
  feed(s, 'task_started');
  item(s, 'reason', 'Reasoning', 1000, 2500);
  item(s, 'message', 'AgentMessage', 2000, 3000);
  item(s, 'tool', 'McpToolCall', 3000, 12000);
  usage(s, 'request', 120);
  const result = summarizeTurns([s, s]);
  assert.deepEqual(result.speedSamples, [{ t: 3000, tokens: 120, duration: 2000, speed: 60 }]);
  assert.equal(result.lastOutputTps, 60);
  assert.equal(result.trend[0].speed, 60);
  assert.equal(result.toolMs, 9000);
});

test('measured messages take priority; another request may use the fallback', () => {
  const s = state();
  feed(s, 'task_started');
  item(s, 'message', 'AgentMessage', 1000, 2000, 50);
  usage(s, 'measured', 800);
  item(s, 'reason', 'Reasoning', 3000, 5000);
  usage(s, 'measured', 800); // replay must not consume the next request's intervals
  usage(s, 'next', 180);
  assert.deepEqual(summarizeTurns([s]).speedSamples.map(sample => sample.speed), [50, 90]);
});

test('no sample without both request usage and credible model timing', () => {
  const s = state();
  feed(s, 'task_started');
  item(s, 'tool', 'CommandExecution', 1000, 2000);
  usage(s, 'tool-only', 120);
  item(s, 'short', 'AgentMessage', 3000, 3500, undefined);
  usage(s, 'wrong-thread', 200, 'child');
  usage(s, 'missing-usage', undefined);
  assert.equal(summarizeTurns([s]).lastOutputTps, null);
});
