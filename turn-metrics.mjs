const modelItems = new Set(['Reasoning', 'AgentMessage']);
const toolItems = new Set(['CommandExecution', 'McpToolCall', 'WebSearch', 'DynamicToolCall', 'ImageView', 'FileChange', 'CollabAgentToolCall']);

function usageTotal(usage) {
  if (Number.isSafeInteger(usage?.total_tokens) && usage.total_tokens >= 0) return usage.total_tokens;
  const input = usage?.input_tokens, output = usage?.output_tokens;
  return Number.isSafeInteger(input) && input >= 0 && Number.isSafeInteger(output) && output >= 0 ? input + output : null;
}

export function sessionTokenTotal(parts) {
  // Parts are oldest first, with the currently selected rollout last. A
  // checkpoint already includes earlier requests: never sum checkpoints.
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    const total = part.threadTokenTotal ?? part.legacyTokenTotal;
    if (total != null) return total;
    // A newer file with request data but no checkpoint requires the fallback.
    if ([...part.timeline.values()].some(turn => turn.requests.size)) break;
  }
  const requests = new Map();
  for (const part of parts) for (const turn of part.timeline.values()) {
    for (const [id, usage] of turn.requests) requests.set(id, usage);
  }
  const totals = [...requests.values()].map(usageTotal);
  return totals.length && totals.every(total => total != null) ? totals.reduce((sum, total) => sum + total, 0) : null;
}

export function observeTurn(state, record) {
  const payload = record.payload || {};
  const type = record.type === 'event_msg' ? payload.type : record.type;
  if (type === 'token_usage_record') {
    const owner = typeof payload.thread_id === 'string' ? payload.thread_id.toLowerCase() : null;
    if (owner && state.rolloutThreadId && owner !== state.rolloutThreadId) return;
    if (owner && owner === state.rolloutThreadId) {
      state.threadTokenTotal = usageTotal(payload.thread_token_usage) ?? state.threadTokenTotal;
    }
  }
  if (type === 'token_count') {
    state.legacyTokenTotal = usageTotal(payload.info?.total_token_usage) ?? state.legacyTokenTotal;
  }
  const time = Date.parse(record.timestamp) || 0;
  if (type === 'task_started') state.activeTurn = payload.turn_id;
  const id = payload.turn_id || state.activeTurn;
  if (!id) return;
  let turn = state.timeline.get(id);
  if (!turn) state.timeline.set(id, turn = {
    id, time, model: null, items: new Map(), requests: new Map(), legacy: new Map(),
    pendingModelItems: new Map(), requestSpeeds: new Map(), ttft: null, started: false
  });
  if (typeof payload.model === 'string') turn.model = payload.model;
  if (type === 'task_started') turn.started = true;
  if (type === 'task_complete') {
    if (Number.isFinite(payload.time_to_first_token_ms)) turn.ttft = payload.time_to_first_token_ms;
    if (state.activeTurn === id) state.activeTurn = null;
  }
  if (type === 'item_completed' && payload.item?.id) {
    const { started_at_ms: start, completed_at_ms: end, content_token_count: tokens } = payload;
    const kind = payload.item.type;
    if (Number.isFinite(start) && Number.isFinite(end) && end > start && (modelItems.has(kind) || toolItems.has(kind))) {
      const item = { kind, start, end, tokens };
      if (modelItems.has(kind) && !turn.items.has(payload.item.id)) turn.pendingModelItems.set(payload.item.id, item);
      turn.items.set(payload.item.id, item);
    }
  }
  if (type === 'token_usage_record' && payload.usage) {
    if (payload.response_id) {
      if (!turn.requests.has(payload.response_id)) {
        const items = [...turn.pendingModelItems.values()];
        turn.pendingModelItems.clear();
        const tokens = payload.usage.output_tokens;
        // Prefer measured message samples; a request-level estimate also counts reasoning/tool-call output.
        if (Number.isSafeInteger(tokens) && tokens > 0 && items.length && !items.some(isMeasuredMessage)) {
          const duration = intervalLength(items);
          if (duration >= 500) {
            turn.requestSpeeds.set(payload.response_id, sample(Math.max(...items.map(item => item.end)), tokens, duration));
          }
        }
      }
      turn.requests.set(payload.response_id, payload.usage);
    }
    const {input_tokens: input, cached_input_tokens: cached} = payload.usage;
    if (input > 0) state.contextCache = Number.isFinite(cached) ? {input, cached} : null;
  }
  if (type === 'token_count') {
    const info = payload.info;
    const usage = info?.last_token_usage;
    const total = info?.total_token_usage?.total_tokens;
    if (usage?.input_tokens > 0 && Number.isFinite(total) && total > 0 && !info.last_usage_includes_reasoning) {
      turn.legacy.set(total, usage);
    }
    if (usage?.input_tokens > 0) {
      state.contextCache = !info.last_usage_includes_reasoning && Number.isFinite(usage.cached_input_tokens)
        ? { input: usage.input_tokens, cached: usage.cached_input_tokens }
        : null;
    }
  }
}

function intervalLength(items) {
  if (!items.length) return null;
  let end = 0;
  return items.sort((a, b) => a.start - b.start).reduce((total, item) => {
    const length = Math.max(0, item.end - Math.max(end, item.start));
    end = Math.max(end, item.end);
    return total + length;
  }, 0);
}

function isMeasuredMessage(item) {
  return item.kind === 'AgentMessage' && Number.isFinite(item.tokens) && item.tokens > 0 && item.end - item.start >= 500;
}

function sample(t, tokens, duration) {
  return { t, tokens, duration, speed: 1000 * tokens / duration };
}

export function summarizeTurns(parts) {
  const turns = new Map();
  for (const part of parts) for (const [id, incoming] of part.timeline) {
    const turn = turns.get(id);
    if (!turn) {
      turns.set(id, { ...incoming, items: new Map(incoming.items), requests: new Map(incoming.requests), legacy: new Map(incoming.legacy), requestSpeeds: new Map(incoming.requestSpeeds) });
      continue;
    }
    for (const key of ['items', 'requests', 'legacy', 'requestSpeeds']) for (const [entry, value] of incoming[key] || []) turn[key].set(entry, value);
    turn.time = Math.min(turn.time || Infinity, incoming.time || Infinity);
    turn.model = incoming.model ?? turn.model;
    turn.ttft = incoming.ttft ?? turn.ttft;
    turn.started ||= incoming.started;
  }
  const summary = { turns: 0, steps: 0, modelMs: null, toolMs: null, ttftMs: null, trend: [], speedSamples: [], lastOutputTps: null };
  const seenResponses = new Set();
  for (const turn of [...turns.values()].sort((a, b) => a.time - b.time)) {
    if (turn.started) summary.turns++;
    const samples = [];
    const requests = turn.requests.size ? [...turn.requests].flatMap(([id, usage]) => {
      if (seenResponses.has(id)) return [];
      seenResponses.add(id);
      if (turn.requestSpeeds.has(id)) samples.push(turn.requestSpeeds.get(id));
      return [usage];
    }) : [...turn.legacy.values()];
    summary.steps += requests.length;
    let input = 0, cached = 0;
    for (const usage of requests) {
      if (usage.input_tokens > 0 && Number.isFinite(usage.cached_input_tokens) && usage.cached_input_tokens >= 0 && usage.cached_input_tokens <= usage.input_tokens) {
        input += usage.input_tokens;
        cached += usage.cached_input_tokens;
      }
    }
    const items = [...turn.items.values()];
    for (const item of items.filter(isMeasuredMessage)) samples.push(sample(item.end, item.tokens, item.end - item.start));
    summary.speedSamples.push(...samples);
    const modelMs = intervalLength(items.filter(item => modelItems.has(item.kind)));
    const toolMs = intervalLength(items.filter(item => toolItems.has(item.kind)));
    if (modelMs !== null) summary.modelMs = (summary.modelMs ?? 0) + modelMs;
    if (toolMs !== null) summary.toolMs = (summary.toolMs ?? 0) + toolMs;
    if (turn.ttft !== null) summary.ttftMs = turn.ttft;
    if (turn.started && (samples.length || input)) {
      const output = samples.reduce((sum, item) => sum + item.tokens, 0);
      const duration = samples.reduce((sum, item) => sum + item.duration, 0);
      summary.trend.push({ round: summary.turns, time: turn.time, model: turn.model, speed: duration ? 1000 * output / duration : null, hit: input ? 100 * cached / input : null, output, ttft: turn.ttft });
    }
  }
  summary.trend = summary.trend.slice(-30);
  summary.speedSamples = summary.speedSamples.sort((a, b) => a.t - b.t).slice(-30);
  summary.lastOutputTps = summary.speedSamples.at(-1)?.speed ?? null;
  return summary;
}
