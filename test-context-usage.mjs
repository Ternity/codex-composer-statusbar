import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newContextUsage, observeContextUsage } from './context-usage.mjs';

const item = payload => ({type:'response_item',payload});
const usage = input => ({type:'token_usage_record',payload:{usage:{input_tokens:input}}});
const count = input => ({type:'event_msg',payload:{type:'token_count',info:{last_token_usage:{input_tokens:input}}}});
const assistant = text => item({type:'message',role:'assistant',content:[{type:'output_text',text}]});
const toolCall = item({type:'function_call',id:'call',arguments:'12345678'});
const toolOutput = item({type:'function_call_output',id:'output',output:'123456789012'});

test('attributes only the input preceding generation, including previous tool results', () => {
  const state = newContextUsage();
  for (const event of [assistant('1234'), toolCall, usage(100), toolOutput, count(100)]) {
    observeContextUsage(state, event);
  }
  assert.deepEqual(state.latest, {input:100,model:0,tools:0});
  for (const event of [toolOutput, assistant('5678'), count(120)]) observeContextUsage(state, event);
  assert.deepEqual(state.latest, {input:120,model:1,tools:5});
});

test('compaction discards pre-compaction entries and counts retained history once', () => {
  const state = newContextUsage();
  for (const event of [assistant('old text'), toolCall, toolOutput, usage(120), {
    type:'compacted',payload:{replacement_history:[toolOutput.payload]}
  }, assistant('new text'), count(100)]) observeContextUsage(state, event);
  assert.deepEqual(state.latest, {input:100,model:0,tools:3});
});

test('a new measured input without a generation boundary does not reuse an old estimate', () => {
  const state = newContextUsage();
  for (const event of [assistant('text'), count(80), count(90)]) observeContextUsage(state, event);
  assert.equal(state.latest, null);
});
