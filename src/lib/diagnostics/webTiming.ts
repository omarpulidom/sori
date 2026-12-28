// Document-relative timings only. No resource names, URLs, bodies or page content.
export const webTimingScript = `
(function () {
  if (window.top !== window || location.origin !== 'https://www.youtube.com') return;
  function report() {
    try {
      var n = performance.getEntriesByType('navigation')[0];
      var t = n || performance.timing;
      if (!t) return;
      var base = n ? 0 : t.navigationStart;
      function ms(key) { return t[key] ? Math.round(t[key] - base) : null; }
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'soriNavigationTiming',
        dnsStart: ms('domainLookupStart'), dnsEnd: ms('domainLookupEnd'),
        connectStart: ms('connectStart'), connectEnd: ms('connectEnd'),
        request: ms('requestStart'), response: ms('responseStart'), received: ms('responseEnd'),
        interactive: ms('domInteractive'), dom: ms('domContentLoadedEventEnd'),
        complete: ms('domComplete'), load: ms('loadEventEnd')
      }));
    } catch (_) {}
  }
  if (document.readyState === 'complete') setTimeout(report, 0);
  else window.addEventListener('load', function () { setTimeout(report, 0); }, { once: true });
})(); true;`

export function webTimingFields(value: unknown) {
  if (
    !value ||
    typeof value !== 'object' ||
    !('type' in value) ||
    value.type !== 'soriNavigationTiming'
  )
    return
  const data = value as Record<string, unknown>
  const time = (key: string) => {
    const v = data[key]
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 180000 ? v : undefined
  }
  const delta = (start: string, end: string) => {
    const a = time(start)
    const b = time(end)
    return a !== undefined && b !== undefined && b >= a ? b - a : undefined
  }
  return {
    dnsMs: delta('dnsStart', 'dnsEnd'),
    connectMs: delta('connectStart', 'connectEnd'),
    requestAtMs: time('request'),
    ttfbMs: delta('request', 'response'),
    responseAtMs: time('response'),
    bodyMs: delta('response', 'received'),
    interactiveAtMs: time('interactive'),
    domAtMs: time('dom'),
    resourcesMs: delta('dom', 'complete'),
    loadAtMs: time('load'),
  }
}
