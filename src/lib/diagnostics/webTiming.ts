// Document-relative timings only. No resource names, URLs, bodies or page content.
export const webTimingScript = `
(function () {
  if (window.top !== window || location.origin !== 'https://www.youtube.com') return;
  if (window.__soriTimingInstalled) return;
  window.__soriTimingInstalled = true;
  var started = performance.now(), tasks = [], resources = [], observer, taskObserver, truncated = false;
  function collect(entries) {
    entries.forEach(function (entry) {
      if (resources.length < 1500) resources.push(entry);
      else truncated = true;
    });
  }
  // Retain a bounded list only until load. Do not resize or clear the page's buffers.
  try {
    observer = new PerformanceObserver(function (list) { collect(list.getEntries()); });
    observer.observe({ type: 'resource', buffered: true });
  } catch (_) { observer = null; }
  try {
    if (PerformanceObserver.supportedEntryTypes.indexOf('longtask') >= 0) {
      taskObserver = new PerformanceObserver(function (list) {
        tasks = tasks.concat(list.getEntries()).slice(0, 512);
      });
      taskObserver.observe({ type: 'longtask', buffered: true });
    }
  } catch (_) { taskObserver = null; }
  function domReady() {
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'soriDomReady' }));
    } catch (_) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', domReady, {once:true});
  function category(r) {
    var kind = r.initiatorType, type = r.contentType || '';
    if (kind === 'script' || type.indexOf('javascript') >= 0) return 'jsAsset';
    if (kind === 'img' || kind === 'image' || type.indexOf('image/') === 0) return 'image';
    if (type.indexOf('font/') === 0 || /[.](woff2?|ttf|otf)([?#]|$)/i.test(r.name || '')) return 'font';
    if (type === 'text/css' || /[.]css([?#]|$)/i.test(r.name || '')) return 'css';
    if (kind === 'fetch' || kind === 'xmlhttprequest') return 'fetch';
    return 'other';
  }
  function summarize(start, end) {
    var out = {observerAtMs: Math.round(started), longTasksSupported: !!taskObserver};
    if (observer) {
      collect(observer.takeRecords());
      observer.disconnect();
    }
    if (!resources.length) collect(performance.getEntriesByType('resource'));
    out.resourceCount = resources.length;
    out.resourcesTruncated = truncated;
    if (taskObserver) {
      tasks = tasks.concat(taskObserver.takeRecords());
      taskObserver.disconnect();
    }
    if (!(end >= start && start > 0)) return out;
    var spans = [], last = 0;
    out.postDomCount = 0;
    out.postDomBusyMs = 0;
    out.transferBytes = 0;
    out.sizedCount = 0;
    resources.forEach(function (r) {
      var a = Math.max(start, r.startTime), b = Math.min(end, r.responseEnd);
      if (!(b > a)) return;
      spans.push([a,b]);
      var group = category(r);
      out.postDomCount++;
      out[group+'Count'] = (out[group+'Count'] || 0) + 1;
      out[group+'MaxMs'] = Math.max(out[group+'MaxMs'] || 0, Math.round(b-a));
      if (r.transferSize > 0) {
        out.transferBytes += r.transferSize;
        out.sizedCount++;
        out[group+'Bytes'] = (out[group+'Bytes'] || 0) + r.transferSize;
      }
      last = Math.max(last, b);
    });
    var cursor = start;
    spans.sort(function (a,b) { return a[0]-b[0]; }).forEach(function (span) {
      out.postDomBusyMs += Math.max(0, span[1]-Math.max(cursor, span[0]));
      cursor = Math.max(cursor, span[1]);
    });
    out.postDomBusyMs = Math.round(out.postDomBusyMs);
    out.tailMs = Math.round(end - (last || start));
    if (taskObserver) {
      out.longTaskCount = out.longTaskMs = 0;
      tasks.forEach(function (task) {
        var overlap = Math.min(end, task.startTime + task.duration) - Math.max(start, task.startTime);
        if (overlap > 0) { out.longTaskCount++; out.longTaskMs += overlap; }
      });
      out.longTaskMs = Math.round(out.longTaskMs);
    }
    return out;
  }
  function report() {
    try {
      var n = performance.getEntriesByType('navigation')[0];
      var t = n || performance.timing;
      if (!t) return;
      var base = n ? 0 : t.navigationStart;
      function ms(key) { return t[key] ? Math.round(t[key] - base) : null; }
      var details;
      try { details = summarize(ms('domContentLoadedEventEnd'), ms('domComplete')); } catch (_) {}
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'soriNavigationTiming', details,
        dnsStart: ms('domainLookupStart'), dnsEnd: ms('domainLookupEnd'),
        connectStart: ms('connectStart'), connectEnd: ms('connectEnd'),
        request: ms('requestStart'), response: ms('responseStart'), received: ms('responseEnd'),
        interactive: ms('domInteractive'), dom: ms('domContentLoadedEventEnd'),
        complete: ms('domComplete'), load: ms('loadEventEnd')
      }));
    } catch (_) {} finally {
      if (observer) observer.disconnect();
      if (taskObserver) taskObserver.disconnect();
      tasks = []; resources = [];
    }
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
    ...resourceFields(data.details),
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

function resourceFields(value: unknown) {
  if (!value || typeof value !== 'object') return
  const data = value as Record<string, unknown>
  const fields: Record<string, number | boolean> = {}
  const keys = [
    'observerAtMs',
    'resourceCount',
    'postDomCount',
    'postDomBusyMs',
    'tailMs',
    'transferBytes',
    'sizedCount',
    'longTaskCount',
    'longTaskMs',
  ]
  for (const kind of [
    // The journal excludes fields containing 'script'. Only export aggregate numbers.
    'jsAsset',
    'image',
    'font',
    'css',
    'fetch',
    'other',
  ]) {
    keys.push(`${kind}Count`, `${kind}MaxMs`, `${kind}Bytes`)
  }
  for (const key of keys) {
    const v = data[key]
    const max = key.endsWith('Bytes') ? 2 ** 32 : key.endsWith('Count') ? 1500 : 180000
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max) fields[key] = v
  }
  for (const key of [
    'longTasksSupported',
    'resourcesTruncated',
  ]) {
    if (typeof data[key] === 'boolean') fields[key] = data[key]
  }
  return fields
}
