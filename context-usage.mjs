const calls = new Map([
  ['function_call', 'arguments'],
  ['custom_tool_call', 'input'],
  ['function_call_output', 'output'],
  ['custom_tool_call_output', 'output'],
  ['local_shell_call', 'action'],
  ['web_search_call', 'action']
]);

export function newContextUsage() {
  return {modelBytes:0, toolBytes:0, seen:new Set(), boundary:null, latest:null, pairedInput:null};
}

function textBytes(value) {
  if (typeof value === 'string') return Buffer.byteLength(value);
  if (Array.isArray(value)) return value.reduce((sum, part) => sum + textBytes(part), 0);
  if (value && typeof value.text === 'string') return Buffer.byteLength(value.text);
  return 0;
}

function observeItem(state, item, generated = true) {
  if (!item || typeof item !== 'object') return;
  const field = calls.get(item.type);
  const assistant = item.type === 'message' && item.role === 'assistant';
  if (item.id && state.seen.has(item.id)) return;
  if (generated && (assistant || item.type === 'reasoning' || (field && field !== 'output'))) {
    state.boundary ??= {modelBytes:state.modelBytes, toolBytes:state.toolBytes};
  }
  if (assistant) {
    state.modelBytes += textBytes(item.content);
  } else if (field) {
    const value = item[field];
    state.toolBytes += value && !Array.isArray(value) && typeof value === 'object'
      ? Buffer.byteLength(JSON.stringify(value)) : textBytes(value);
  } else {
    return;
  }
  if (item.id) state.seen.add(item.id);
}

export function observeContextUsage(state, entry) {
  const item = entry.payload;
  if (entry.type === 'response_item') {
    observeItem(state, item);
    return;
  }
  if (entry.type === 'compacted') {
    Object.assign(state, newContextUsage());
    if (Array.isArray(item?.replacement_history)) {
      for (const retained of item.replacement_history) observeItem(state, retained, false);
    }
    return;
  }
  const record = entry.type === 'token_usage_record' || item?.type === 'token_usage_record';
  if (item?.type === 'task_started' || item?.type === 'turn_aborted') {
    state.boundary = null;
    state.pairedInput = null;
    return;
  }
  const input = record ? item?.usage?.input_tokens
    : item?.type === 'token_count' ? item.info?.last_token_usage?.input_tokens : null;
  if (!Number.isFinite(input) || input <= 0) return;
  // Modern rollouts can write a tool result between these two records for the same request.
  if (!record && state.pairedInput === input && !state.boundary) {
    state.pairedInput = null;
    return;
  }
  if (state.boundary) {
    state.latest = {
      input,
      model: Math.ceil(state.boundary.modelBytes / 4),
      tools: Math.ceil(state.boundary.toolBytes / 4)
    };
  } else if (state.latest?.input !== input) {
    state.latest = null;
  }
  state.boundary = null;
  state.pairedInput = record ? input : null;
}
