/*
 * Pricing core shared by the injected overlay and Node tests.
 * UMD keeps the injected script dependency-free while allowing direct require() in tests.
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.CXSBPricing = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var SCHEDULE = "deepseek-cn";

  /*
   * 中国法定节假日的周一至周五日期（北京时间）。周末本身已按空闲时段处理，
   * 因此这里只列落在工作日的法定休假日；调休上班的周末仍不是周一至周五，仍算空闲。
   * 数据同步自 chinese-calendar 1.12.1（2025–2027）。每年国务院公布新安排后应更新本表。
   */
  var DEEPSEEK_CN_HOLIDAYS = new Set((
    "2025-01-01 2025-01-28 2025-01-29 2025-01-30 2025-01-31 " +
    "2025-02-03 2025-02-04 2025-04-04 2025-05-01 2025-05-02 " +
    "2025-05-05 2025-06-02 2025-10-01 2025-10-02 2025-10-03 " +
    "2025-10-06 2025-10-07 2025-10-08 " +
    "2026-01-01 2026-01-02 2026-02-16 2026-02-17 2026-02-18 " +
    "2026-02-19 2026-02-20 2026-02-23 2026-04-06 2026-05-01 " +
    "2026-05-04 2026-05-05 2026-06-19 2026-09-25 2026-10-01 " +
    "2026-10-02 2026-10-05 2026-10-06 2026-10-07 " +
    "2027-01-01 2027-02-05 2027-02-08 2027-02-09 2027-02-10 " +
    "2027-02-11 2027-02-12 2027-04-05 2027-05-03 2027-05-04 " +
    "2027-05-05 2027-06-09 2027-09-15 2027-10-01 2027-10-04 " +
    "2027-10-05 2027-10-06 2027-10-07"
  ).split(" "));

  function finiteNonNegative(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0;
  }

  function validRateSet(rates) {
    return !!rates && ["input", "cached", "write", "output"].every(function (field) {
      return finiteNonNegative(rates[field]);
    });
  }

  function isTimedRates(rates) {
    return !!rates && (rates.schedule != null || rates.peak != null);
  }

  function beijingParts(timestampMs) {
    // Asia/Shanghai is UTC+8 all year (no daylight saving).
    var date = new Date(timestampMs + 8 * 60 * 60 * 1000);
    return {
      date: date.getUTCFullYear() + "-" + String(date.getUTCMonth() + 1).padStart(2, "0") + "-" + String(date.getUTCDate()).padStart(2, "0"),
      weekday: date.getUTCDay(),
      hour: date.getUTCHours()
    };
  }

  function isDeepSeekPeakAt(timestampMs) {
    if (!Number.isFinite(timestampMs)) return false;
    var local = beijingParts(timestampMs);
    if (local.weekday === 0 || local.weekday === 6 || DEEPSEEK_CN_HOLIDAYS.has(local.date)) return false;
    return (local.hour >= 9 && local.hour < 12) || (local.hour >= 14 && local.hour < 18);
  }

  function rateCost(tokens, rates) {
    return ((tokens.input - tokens.cached - tokens.write) * rates.input
      + tokens.cached * rates.cached
      + tokens.write * rates.write
      + tokens.output * rates.output) / 1000000;
  }

  function costBreakdown(metrics, rates) {
    if (!rates || !metrics) return null;

    if (isTimedRates(rates)) {
      if (rates.schedule !== SCHEDULE || !validRateSet(rates) || !validRateSet(rates.peak)) return null;
      if (!Array.isArray(metrics.usageByHour) || metrics.usageByHour.length === 0) return null;
      var result = { total: 0, peak: 0, offPeak: 0, timed: true };
      for (var i = 0; i < metrics.usageByHour.length; i++) {
        var bucket = metrics.usageByHour[i];
        if (!bucket || !Number.isFinite(bucket.hour)
          || !finiteNonNegative(bucket.input) || !finiteNonNegative(bucket.cached)
          || !finiteNonNegative(bucket.write) || !finiteNonNegative(bucket.output)
          || bucket.cached + bucket.write > bucket.input) return null;
        var cost = rateCost(bucket, isDeepSeekPeakAt(bucket.hour) ? rates.peak : rates);
        if (!Number.isFinite(cost) || cost < 0) return null;
        if (isDeepSeekPeakAt(bucket.hour)) result.peak += cost;
        else result.offPeak += cost;
        result.total += cost;
      }
      return result;
    }

    if (!validRateSet(rates)) return null;
    var input = metrics.inputTokens, cached = metrics.cacheReadTokens;
    var written = metrics.cacheWriteTokens, output = metrics.outputTokens;
    if (![input, cached, written, output].every(finiteNonNegative) || cached + written > input) return null;
    var total = rateCost({ input: input, cached: cached, write: written, output: output }, rates);
    return Number.isFinite(total) && total >= 0 ? { total: total, peak: 0, offPeak: total, timed: false } : null;
  }

  function estimateCost(metrics, rates) {
    var breakdown = costBreakdown(metrics, rates);
    return breakdown ? breakdown.total : null;
  }

  function sessionCostBreakdown(metrics, readRates) {
    var usage = Array.isArray(metrics.pricingUsage) ? metrics.pricingUsage : [];
    var identified = usage.filter(function (group) { return !!group.model; });
    // Older logs may only expose session totals. Never use the compose picker's
    // model for those totals: the account/model can change without a new request.
    if (!identified.length) return metrics.model ? costBreakdown(metrics, readRates(metrics.model)) : null;
    var result = { total: 0, peak: 0, offPeak: 0, timed: false };
    for (var i = 0; i < usage.length; i++) {
      var group = usage[i];
      var model = group.model;
      if (!model) return null;
      var cost = costBreakdown(group, readRates(model));
      if (!cost) return null;
      result.total += cost.total;
      if (cost.timed) {
        result.peak += cost.peak;
        result.offPeak += cost.offPeak;
        result.timed = true;
      }
    }
    return result;
  }

  return Object.freeze({
    DEEPSEEK_CN_HOLIDAYS: DEEPSEEK_CN_HOLIDAYS,
    SCHEDULE: SCHEDULE,
    costBreakdown: costBreakdown,
    sessionCostBreakdown: sessionCostBreakdown,
    estimateCost: estimateCost,
    isDeepSeekPeakAt: isDeepSeekPeakAt,
    isTimedRates: isTimedRates,
    validRateSet: validRateSet
  });
});
