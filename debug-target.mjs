export function pickPage(targets) {
  return (Array.isArray(targets) ? targets : []).find(target => {
    if (target?.type !== 'page' || !target.webSocketDebuggerUrl) return false;
    try {
      const url = new URL(target.url);
      return url.protocol === 'app:' && url.host === '-' &&
        url.pathname === '/index.html' && !url.searchParams.has('initialRoute');
    } catch {
      return false;
    }
  }) ?? null;
}
