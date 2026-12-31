export function observeSubscriptionQuota(state, entry) {
  const item = entry.payload;
  if (entry.type === 'session_meta') {
    state.sessionProvider = item?.model_provider;
    state.nextProvider = state.sessionProvider;
  } else if (item?.type === 'thread_settings_applied') {
    state.nextProvider = item.thread_settings?.model_provider_id ?? state.nextProvider;
  } else if (entry.type === 'turn_context') {
    state.requestModel = typeof item?.model === 'string' ? item.model : null;
  }
  if (item?.type !== 'token_count') return;

  const observedAt = Date.parse(entry.timestamp);
  if (!Number.isFinite(observedAt) || observedAt < (state.lastObserved ?? 0)) return;
  const usage = item.info?.last_token_usage;
  const hasUsage = Number.isSafeInteger(usage?.input_tokens) && usage.input_tokens > 0 &&
    Number.isSafeInteger(usage.output_tokens) && usage.output_tokens >= 0;
  const provider = state.nextProvider;
  if (hasUsage) {
    state.lastProvider = provider;
    state.lastObserved = observedAt;
    state.quota = null;
    state.proxySample = null;
  } else if (usage || provider !== 'openai' ||
      (state.lastProvider ?? state.sessionProvider) !== 'openai') {
    // Ignore zero-usage placeholders and quota-only events after a provider change.
    return;
  }
  if (provider !== 'openai' && provider !== 'custom') return;
  const limits = item.rate_limits;
  if (limits?.limit_id && limits.limit_id !== 'codex') return;
  if (!limits?.primary && !limits?.secondary) return;
  state.lastObserved = observedAt;
  const windows = [limits.primary, limits.secondary].flatMap(window => {
    if (![300, 10080].includes(window?.window_minutes) || !Number.isFinite(window.used_percent) ||
        window.used_percent < 0 || window.used_percent > 100) return [];
    const reset = window.resets_at;
    const resetsAt = Number.isFinite(reset) && reset > 0 ? (reset < 1e12 ? reset * 1000 : reset) : null;
    return [{minutes:window.window_minutes, remaining:100 - window.used_percent, resetsAt}];
  });
  if (!windows.length) return;
  const credits = limits.credits;
  const balance = credits?.balance;
  const creditsText = credits?.unlimited === true ? '不限量'
    : typeof balance === 'string' && /^\d+(?:\.\d+)?$/.test(balance) ? balance
    : Number.isFinite(balance) && balance >= 0 ? String(balance) : null;
  const quota = {observedAt, windows, credits:creditsText};
  if (provider === 'openai') state.quota = quota;
  else state.proxySample = {quota, input:usage.input_tokens, output:usage.output_tokens, model:state.requestModel};
}

export function resolveSubscriptionQuota(state, thread, openDatabase) {
  const sample = state.proxySample;
  if (!sample) return state.quota ?? null;
  if (!thread?.id) return null;
  if (sample.threadId === thread.id) return sample.quota;
  let db;
  try {
    db = openDatabase();
    const at = Math.floor(sample.quota.observedAt / 1000);
    const rows = db.prepare(`
      SELECT p.category, r.request_model, r.model
      FROM proxy_request_logs r LEFT JOIN providers p
        ON p.app_type=r.app_type AND p.id=r.provider_id
      WHERE r.app_type='codex' AND r.data_source='proxy'
        AND r.session_id IN (?, ?) AND r.status_code BETWEEN 200 AND 299
        AND r.created_at BETWEEN ? AND ?
        AND r.input_tokens=? AND r.output_tokens=? LIMIT 2
    `).all('codex_' + thread.id, thread.id, at - 10, at + 10, sample.input, sample.output);
    if (rows.length !== 1 || rows[0].category !== 'official' ||
        (sample.model && ![rows[0].request_model, rows[0].model].includes(sample.model))) return null;
    sample.threadId = thread.id;
    return sample.quota;
  } catch {
    // CC Switch is optional. Missing, locked or incompatible databases are ignored.
    return null;
  } finally {
    db?.close();
  }
}
