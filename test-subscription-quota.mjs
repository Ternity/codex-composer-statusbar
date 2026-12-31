import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { observeSubscriptionQuota, resolveSubscriptionQuota } from './subscription-quota.mjs';

const provider = name => ({type:'session_meta',payload:{model_provider:name}});
const switchProvider = name => ({type:'event_msg',payload:{type:'thread_settings_applied',thread_settings:{model_provider_id:name}}});
const limits = (windows, overrides = {}) => ({
  timestamp:'2026-12-11T05:00:00Z',
  payload:{type:'token_count',rate_limits:{limit_id:'codex', ...windows, ...overrides}}
});
const withUsage = entry => ({
  ...entry,
  payload:{...entry.payload,info:{last_token_usage:{input_tokens:123, output_tokens:45}}}
});
const windows = {
  primary:{window_minutes:300,used_percent:35,resets_at:1796965200},
  secondary:{window_minutes:10080,used_percent:25,resets_at:1797048000000}
};

test('ignores unrelated providers, separate buckets and unsupported windows', () => {
  const state = {};
  observeSubscriptionQuota(state, provider('gateway'));
  observeSubscriptionQuota(state, withUsage(limits(windows)));
  assert.equal(state.quota, null);
  observeSubscriptionQuota(state, switchProvider('openai'));
  for (const row of [limits(windows, {limit_id:'separate-bucket'}), limits({primary:{window_minutes:1,used_percent:1}})]) {
    observeSubscriptionQuota(state, withUsage(row));
    assert.equal(state.quota, null);
  }
  observeSubscriptionQuota(state, withUsage(limits(windows, {credits:{balance:'12.5'}})));
  assert.deepEqual(state.quota.windows.map(row => row.remaining), [65, 75]);
  assert.deepEqual(state.quota.windows.map(row => row.resetsAt), [1796965200000, 1797048000000]);
  assert.equal(state.quota.credits, '12.5');
  observeSubscriptionQuota(state, switchProvider('gateway'));
  observeSubscriptionQuota(state, limits(windows));
  assert.equal(state.quota.windows.length, 2);
  observeSubscriptionQuota(state, withUsage(limits(windows)));
  assert.equal(state.quota, null);
  observeSubscriptionQuota(state, switchProvider('openai'));
  assert.equal(state.quota, null);
});

test('custom bucket alone cannot establish a subscription', () => {
  const state = {};
  observeSubscriptionQuota(state, provider('custom'));
  observeSubscriptionQuota(state, limits(windows, {limit_id:null}));
  assert.equal(resolveSubscriptionQuota(state, {}, () => {throw Error('unused')}), null);
  observeSubscriptionQuota(state, limits(windows, {plan_type:null}));
  assert.equal(resolveSubscriptionQuota(state, {}, () => {throw Error('unused')}), null);
  observeSubscriptionQuota(state, switchProvider('custom'));
  observeSubscriptionQuota(state, limits({}, {limit_id:'other'}));
  assert.equal(resolveSubscriptionQuota(state, {}, () => {throw Error('unused')}), null);
  observeSubscriptionQuota(state, switchProvider('gateway'));
  assert.equal(resolveSubscriptionQuota(state, {}, () => {throw Error('unused')}), null);
});

test('aggregate routes require an unambiguous official proxy match for this exact request', () => {
  const thread = {id:'example', model:'preselected-model'};
  const row = limits(windows);
  row.payload.info = {last_token_usage:{input_tokens:123, output_tokens:45}};
  function check(category, sid='codex_example', offset=0, input=123, duplicate=false, model='demo') {
    const state = {};
    observeSubscriptionQuota(state, provider('custom'));
    observeSubscriptionQuota(state, {type:'turn_context', payload:{model}});
    observeSubscriptionQuota(state, row);
    observeSubscriptionQuota(state, switchProvider('openai'));
    observeSubscriptionQuota(state, {type:'turn_context', payload:{model:'preselected-model'}});
    return resolveSubscriptionQuota(state, thread, () => {
      const db = new DatabaseSync(':memory:');
      db.exec(`CREATE TABLE providers (id, app_type, category);
        CREATE TABLE proxy_request_logs (provider_id, app_type, data_source, session_id,
          status_code, created_at, input_tokens, output_tokens, request_model, model);`);
      db.prepare("INSERT INTO providers VALUES (1,'codex',?)").run(category);
      db.prepare("INSERT INTO proxy_request_logs VALUES (1,'codex','proxy',?,200,?,?,45,'demo','demo')")
        .run(sid, Date.parse(row.timestamp)/1000 + offset, input);
      if (duplicate) db.exec('INSERT INTO proxy_request_logs SELECT * FROM proxy_request_logs');
      return db;
    });
  }
  assert.equal(check('official').windows.length, 2);
  assert.equal(check('third_party'), null);
  assert.equal(check('official','other'), null);
  assert.equal(check('official','example',60), null);
  assert.equal(check('official','example',0,124), null);
  assert.equal(check('official','example',0,123,true), null);
  assert.equal(check('official','example',0,123,false,'other-model'), null);
  const state = {};
  observeSubscriptionQuota(state, provider('custom'));
  observeSubscriptionQuota(state, row);
  assert.equal(resolveSubscriptionQuota(state, thread, () => {throw Error('unavailable')}), null);
  observeSubscriptionQuota(state, {...row,payload:{...row.payload,rate_limits:null}});
  assert.equal(state.proxySample, null);
});
