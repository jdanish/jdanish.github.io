const CACHE_NAME = 'gm-reference-shell-v20261214-current-doc-sticky-mobile-flush-top-v10';
const PDF_CACHE_NAME = 'gm-reference-pdfs-v1';
const IMAGE_CACHE_NAME = 'gm-reference-images-v1';
const pdfWarmPromises = new Map();
const pdfFetchTraceCounts = new Map();

function tracePdfResponse(event, url, request, response, cacheHit, startedAt, error = null) {
  const key = url.pathname;
  const requestNumber = (pdfFetchTraceCounts.get(key) || 0) + 1;
  pdfFetchTraceCounts.set(key, requestNumber);

  // Keep a small sample per PDF plus every failed request, so diagnostics show
  // range semantics without flooding the app's bounded local event log.
  if (requestNumber > 4 && !error && Number(response?.status) < 400) return;

  const details = {
    at: new Date().toISOString(),
    url: key,
    requestNumber,
    rangeHeader: request.headers.get('range') || null,
    cacheHit: Boolean(cacheHit),
    status: Number(response?.status) || null,
    contentRange: response?.headers?.get('content-range') || null,
    contentLength: response?.headers?.get('content-length') || null,
    acceptRanges: response?.headers?.get('accept-ranges') || null,
    contentType: response?.headers?.get('content-type') || null,
    elapsedMs: Math.round(performance.now() - startedAt),
    error: error ? String(error?.message || error).slice(0, 300) : null,
  };

  const notifyClients = self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then((clients) => clients.forEach((client) => client.postMessage({
      type: 'GM_PDF_FETCH_TRACE',
      details,
    })))
    .catch(() => {});
  try { event.waitUntil(notifyClients); } catch {}
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith('gm-reference-shell-') && key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (event.data?.type === 'CACHE_PDF' && event.data?.url) {
    const port = event.ports?.[0];
    event.waitUntil(warmPdfCache(String(event.data.url)).then((result) => {
      port?.postMessage({ type: 'PDF_CACHE_RESULT', url: String(event.data.url), ...result });
    }).catch((error) => {
      port?.postMessage({ type: 'PDF_CACHE_RESULT', url: String(event.data.url), ok: false, error: error?.message || String(error) });
    }).finally(() => port?.close?.()));
  }
});

function isPdfUrl(url) {
  return /\.pdf(?:$|[?#])/i.test(url.pathname + url.search);
}

function isImageRequest(request, url) {
  return request.destination === 'image'
    || /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)(?:$|[?#])/i.test(url.pathname + url.search);
}

function parseByteRange(rangeHeader, totalLength) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(String(rangeHeader || '').trim());
  if (!match || (!match[1] && !match[2])) return { invalid: true };

  let start;
  let end;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return { invalid: true };
    start = Math.max(0, totalLength - suffixLength);
    end = totalLength - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : totalLength - 1;
  }

  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) {
    return { invalid: true };
  }
  if (start >= totalLength) return { unsatisfiable: true };
  return { start, end: Math.min(end, totalLength - 1) };
}

function buildRangeResponse(bytes, start, end, totalLength, headers) {
  const partialHeaders = new Headers(headers);
  partialHeaders.set('Accept-Ranges', 'bytes');
  partialHeaders.set('Content-Range', `bytes ${start}-${end}/${totalLength}`);
  partialHeaders.set('Content-Length', String(bytes.byteLength));
  partialHeaders.delete('Content-Encoding');
  return new Response(bytes, { status: 206, statusText: 'Partial Content', headers: partialHeaders });
}

async function cachedByteRangeResponse(response, rangeHeader) {
  if (!rangeHeader) return response;

  const declaredLength = Number(response.headers.get('content-length')) || 0;
  const hasContentEncoding = Boolean(response.headers.get('content-encoding'));
  if (!declaredLength || hasContentEncoding || !response.body?.getReader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    const range = parseByteRange(rangeHeader, bytes.length);
    if (range.unsatisfiable) {
      return new Response(null, {
        status: 416,
        headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${bytes.length}` },
      });
    }
    if (range.invalid) return null;
    return buildRangeResponse(bytes.slice(range.start, range.end + 1), range.start, range.end, bytes.length, response.headers);
  }

  const range = parseByteRange(rangeHeader, declaredLength);
  if (range.unsatisfiable) {
    return new Response(null, {
      status: 416,
      headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${declaredLength}` },
    });
  }
  if (range.invalid) return null;

  const output = new Uint8Array(range.end - range.start + 1);
  const reader = response.body.getReader();
  let position = 0;
  try {
    while (position <= range.end) {
      const { value, done } = await reader.read();
      if (done) break;

      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      const chunkEnd = position + chunk.byteLength;
      const copyStart = Math.max(range.start, position);
      const copyEnd = Math.min(range.end + 1, chunkEnd);
      if (copyEnd > copyStart) {
        output.set(
          chunk.subarray(copyStart - position, copyEnd - position),
          copyStart - range.start
        );
      }
      position = chunkEnd;
    }
  } finally {
    try { await reader.cancel(); } catch {}
  }

  if (position <= range.end) return null;
  const partialHeaders = new Headers(response.headers);
  partialHeaders.set('Accept-Ranges', 'bytes');
  partialHeaders.set('Content-Range', `bytes ${range.start}-${range.end}/${declaredLength}`);
  partialHeaders.set('Content-Length', String(output.byteLength));
  partialHeaders.delete('Content-Encoding');
  return new Response(output, { status: 206, statusText: 'Partial Content', headers: partialHeaders });
}

async function warmPdfCache(urlString) {
  const url = new URL(urlString, self.location.href);
  if (url.origin !== self.location.origin || !isPdfUrl(url)) return false;

  const key = url.href;
  const existing = pdfWarmPromises.get(key);
  if (existing) return existing;

  const work = (async () => {
    const cache = await caches.open(PDF_CACHE_NAME);
    const canonicalRequest = new Request(key, { method: 'GET' });

    if (await cache.match(canonicalRequest)) return { ok: true, cached: true, alreadyCached: true };

    const response = await fetch(canonicalRequest, { cache: 'no-store' });
    if (!response.ok) throw new Error(`PDF fetch failed: ${response.status}`);

    await cache.put(canonicalRequest, response.clone());
    return { ok: true, cached: true, bytes: Number(response.headers.get('content-length')) || 0 };
  })();

  pdfWarmPromises.set(key, work);
  try {
    return await work;
  } finally {
    pdfWarmPromises.delete(key);
  }
}


// Local-development safety: this worker takes over once, then immediately
// unregisters itself so an older cached worker cannot continue intercepting
// localhost requests.
if (self.location.hostname === 'localhost' || self.location.hostname === '127.0.0.1') {
  self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
      try {
        await self.registration.unregister();
      } catch {}
      const clients = await self.clients.matchAll({ type: 'window' });
      clients.forEach((client) => {
        try { client.navigate(client.url); } catch {}
      });
    })());
  });
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // During local development (for example http://localhost:8000), let the
  // dev server handle requests directly. This avoids the PWA cache layer
  // masking server changes or turning a transient local fetch failure into
  // an unhandled service-worker rejection.
  if (self.location.hostname === 'localhost' || self.location.hostname === '127.0.0.1') return;

  if (isPdfUrl(url)) {
    event.respondWith((async () => {
      const startedAt = performance.now();
      let cached = null;
      try {
        const pdfCache = await caches.open(PDF_CACHE_NAME);
        const canonicalRequest = new Request(url.href, { method: 'GET' });
        cached = await pdfCache.match(canonicalRequest);

        // Cached PDFs are complete 200 responses. Record whether PDF.js asked
        // for a range, and answer with a real partial response when it did.
        if (cached) {
          const rangeHeader = event.request.headers.get('range');
          const response = rangeHeader
            ? await cachedByteRangeResponse(cached.clone(), rangeHeader) || cached
            : cached;
          tracePdfResponse(event, url, event.request, response, true, startedAt);
          return response;
        }

        const response = await fetch(event.request);
        tracePdfResponse(event, url, event.request, response, false, startedAt);

        // Store full responses immediately. Range responses are not cached.
        if (response.ok && response.status === 200) {
          event.waitUntil(pdfCache.put(canonicalRequest, response.clone()).catch(() => {}));
        }
        return response;
      } catch (error) {
        tracePdfResponse(event, url, event.request, cached, Boolean(cached), startedAt, error);
        throw error;
      }
    })());
    return;
  }

  // Data-folder URLs can live under any custom path, so checking for a
  // literal `/data/` segment is not enough to keep images out of the shell
  // cache. Refresh images from the server first and keep a separate offline
  // fallback cache; this also avoids serving stale HTML or other cached
  // responses as PNG files in Safari.
  if (isImageRequest(event.request, url)) {
    event.respondWith((async () => {
      const imageCache = await caches.open(IMAGE_CACHE_NAME);
      try {
        const response = await fetch(event.request, { cache: 'no-store' });
        const contentType = response.headers.get('content-type') || '';
        if (response.ok && /^image\//i.test(contentType)) {
          imageCache.put(event.request, response.clone()).catch(() => {});
        }
        return response;
      } catch (err) {
        const cached = await imageCache.match(event.request);
        if (cached) return cached;
        console.warn('[GM-SW] Image fetch failed and no cached response exists:', event.request.url, err);
        return new Response('', { status: 504, statusText: 'Offline and image not cached' });
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(event.request);
    const isDataRequest = /(?:^|\/)data\//i.test(url.pathname);

    // App code, styles, and local libraries are versioned and served from the
    // current shell cache. Data files stay network-first so edits appear.
    if (cached && !isDataRequest && event.request.mode !== 'navigate') return cached;

    try {
      const response = await fetch(event.request, { cache: 'no-store' });
      if (response.ok) cache.put(event.request, response.clone()).catch(() => {});
      return response;
    } catch (err) {
      if (cached) return cached;
      console.warn('[GM-SW] Network fetch failed and no cached response exists:', event.request.url, err);
      return new Response('', { status: 504, statusText: 'Offline and not cached' });
    }
  })());
});
