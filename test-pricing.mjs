import assert from 'node:assert/strict';
import test from 'node:test';
import pricing from './pricing-core.cjs';
import { observeTurn, summarizePricingUsage } from './turn-metrics.mjs';

test('session cost uses recorded provider models and deduplicates resumed requests', () => {
  const first = {timeline: new Map(), rolloutThreadId: 'main'};
  const resumed = {timeline: new Map(), rolloutThreadId: 'main'};
  const record = (response_id, model, thread_id = 'main') => ({
    type: 'token_usage_record', timestamp: '2026-12-14T01:00:00Z',
    payload: {response_id, model, thread_id,
      usage: {input_tokens: 1000000, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0}},
  });
  observeTurn(first, record('a', 'provider-a/flash'));
  observeTurn(resumed, record('a', 'provider-a/flash'));
  observeTurn(resumed, record('b', 'provider-b/flash'));
  observeTurn(resumed, record('c', 'provider-b/flash', 'child'));
  const pricingUsage = summarizePricingUsage([first, resumed]);
  const metrics = {pricingUsage, model: 'gpt-selected-after-account-switch'};
  const rates = {input: 2, cached: 0, write: 0, output: 0};
  const prices = {
    'provider-a/flash': rates,
    'provider-b/flash': {...rates, schedule: pricing.SCHEDULE, peak: {...rates, input: 5}},
  };
  assert.deepEqual(pricing.sessionCostBreakdown(metrics, model => prices[model]),
    {total: 7, peak: 5, offPeak: 0, timed: true});
  assert.equal(pricing.sessionCostBreakdown(metrics, () => undefined), null);
  observeTurn(resumed, record('unknown', null));
  assert.equal(pricing.sessionCostBreakdown({...metrics, pricingUsage: summarizePricingUsage([first, resumed])}, model => prices[model]), null);
});

const flat = { input: 10, cached: 1, write: 5, output: 20 };
const deepSeekFlash = {
  input: 1, cached: 0.02, write: 0, output: 4,
  peak: { input: 2, cached: 0.04, write: 0, output: 8 },
  schedule: 'deepseek-cn'
};
const usage = { input: 1_000_000, cached: 400_000, write: 100_000, output: 100_000 };
const deepSeekUsage = { input: 1_000_000, cached: 400_000, write: 0, output: 100_000 };

test('legacy flat pricing uses the original four-field calculation', () => {
  const metrics = { inputTokens: 1_000_000, cacheReadTokens: 400_000, cacheWriteTokens: 100_000, outputTokens: 100_000 };
  const result = pricing.costBreakdown(metrics, flat);
  assert.deepEqual(result, { total: 7.9, peak: 0, offPeak: 7.9, timed: false });
  assert.equal(pricing.estimateCost(metrics, flat), 7.9);
  assert.equal(pricing.estimateCost({ ...metrics, cacheWriteTokens: null }, flat), null);
});

test('DeepSeek Beijing peak windows are 09:00-12:00 and 14:00-18:00 on non-holiday weekdays', () => {
  const at = (iso) => Date.parse(iso);
  assert.equal(pricing.isDeepSeekPeakAt(at('2026-12-14T01:00:00Z')), true);   // Mon 09:00 Beijing
  assert.equal(pricing.isDeepSeekPeakAt(at('2026-12-14T03:59:59Z')), true);   // Mon 11:59 Beijing
  assert.equal(pricing.isDeepSeekPeakAt(at('2026-12-14T04:00:00Z')), false);  // Mon 12:00 Beijing
  assert.equal(pricing.isDeepSeekPeakAt(at('2026-12-14T05:59:59Z')), false);  // Mon 13:59 Beijing
  assert.equal(pricing.isDeepSeekPeakAt(at('2026-12-14T06:00:00Z')), true);   // Mon 14:00 Beijing
  assert.equal(pricing.isDeepSeekPeakAt(at('2026-12-14T09:59:59Z')), true);   // Mon 17:59 Beijing
  assert.equal(pricing.isDeepSeekPeakAt(at('2026-12-14T10:00:00Z')), false);  // Mon 18:00 Beijing
  assert.equal(pricing.isDeepSeekPeakAt(at('2026-12-18T01:00:00Z')), true);   // Fri 09:00 Beijing
});

test('DeepSeek weekends and Chinese statutory holidays are off-peak all day', () => {
  assert.equal(pricing.isDeepSeekPeakAt(Date.parse('2026-12-12T02:00:00Z')), false); // Sat 10:00 Beijing
  assert.equal(pricing.isDeepSeekPeakAt(Date.parse('2026-12-13T07:00:00Z')), false); // Sun 15:00 Beijing
  assert.equal(pricing.isDeepSeekPeakAt(Date.parse('2026-10-01T02:00:00Z')), false); // Thu National Day 10:00
  assert.equal(pricing.isDeepSeekPeakAt(Date.parse('2026-02-17T07:00:00Z')), false); // Tue Spring Festival 15:00
});

test('DeepSeek Flash peak and off-peak buckets are priced separately and hand-check', () => {
  const metrics = {
    usageByHour: [
      { hour: Date.parse('2026-12-14T02:00:00Z'), ...deepSeekUsage }, // Mon 10:00 Beijing peak
      { hour: Date.parse('2026-12-14T04:00:00Z'), ...deepSeekUsage }  // Mon 12:00 Beijing off-peak
    ]
  };
  const result = pricing.costBreakdown(metrics, deepSeekFlash);
  // Peak: 600k*2 + 400k*0.04 + 100k*0 + 100k*8 = 2.016 CNY.
  // Off-peak: 600k*1 + 400k*0.02 + 100k*0 + 100k*4 = 1.008 CNY.
  assert.equal(result.peak, 2.016);
  assert.equal(result.offPeak, 1.008);
  assert.equal(result.total, 3.024);
  assert.equal(result.timed, true);
  assert.equal(pricing.estimateCost(metrics, deepSeekFlash), 3.024);
});

test('timed pricing refuses incomplete or inconsistent usage instead of silently applying current-time rates', () => {
  assert.equal(pricing.estimateCost({}, deepSeekFlash), null);
  assert.equal(pricing.estimateCost({ usageByHour: [{ hour: 0, input: 10, cached: 4, write: null, output: 1 }] }, deepSeekFlash), null);
  assert.equal(pricing.estimateCost({ usageByHour: [{ hour: 0, input: 10, cached: 8, write: 3, output: 1 }] }, deepSeekFlash), null);
  assert.equal(pricing.estimateCost({ usageByHour: [{ hour: 0, input: 10, cached: 4, write: 0, output: 1 }] }, { ...deepSeekFlash, schedule: 'unknown' }), null);
});
