// Artifacts must never contain query strings, request headers or raw exception text.
export function requestLocation(raw) {
  try {
    const url = new URL(raw);
    return ['https:', 'http:'].includes(url.protocol) ? `${url.origin}${url.pathname}` : url.protocol;
  } catch { return 'URL inválida'; }
}

export function safeError(error, secret = '') {
  const message = String(error?.message ?? error);
  return {
    name: typeof error?.name === 'string' ? error.name : 'Error',
    message: (secret ? message.replaceAll(secret, '[redactado]').replaceAll(encodeURIComponent(secret), '[redactado]') : message)
      .replace(/https?:\/\/[^\s"'<>]+/g, requestLocation)
      .replace(/((?:api[_-]?key|token|authorization)\s*[=:]\s*)[^\s&"']+/gi, '$1[redactado]')
      .slice(0, 600),
  };
}

export function authorizeStadiaRequest(raw, key) {
  const url = new URL(raw);
  if (url.origin !== 'https://tiles.stadiamaps.com' || !key) return raw;
  url.searchParams.set('api_key', key);
  return url.href;
}

export async function withDeadline(operation, timeout, label) {
  let timer;
  try {
    return await Promise.race([
      operation(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label}: plazo de ${timeout} ms agotado`)), timeout);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function captureWithRetry(methods, attempts, secret) {
  for (const [method, capture] of methods) {
    const attempt = { method };
    attempts.push(attempt);
    const started = performance.now();
    try {
      await capture();
      attempt.ok = true;
      return;
    } catch (error) {
      attempt.ok = false;
      attempt.error = safeError(error, secret);
    } finally {
      attempt.ms = Math.round(performance.now() - started);
    }
  }
  throw new Error('Se agotaron los intentos de captura. Consulta visual.captures en browser.json.');
}
