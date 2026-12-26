/* Small request helpers shared by the app and its focused self-tests. */
(() => {
  'use strict';

  function retryAfterMs(value, now = Date.now()) {
    if (!value) return null;
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds >= 0) {
      const delay = seconds * 1000;
      return Number.isFinite(delay) ? delay : null;
    }
    const at = Date.parse(value);
    return Number.isFinite(at) ? Math.max(0, at - now) : null;
  }

  function createRequester({ maxRetries = 2, baseDelay = 250, maxDelay = 2000, maxRetryAfter = 5000, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
    const inflight = new Map();
    async function request(method, key, fetchRequest) {
      const idempotent = String(method || 'GET').toUpperCase() === 'GET';
      if (!idempotent) return fetchRequest();

      if (!inflight.has(key)) {
        const pending = (async () => {
          for (let attempt = 0; ; attempt++) {
            let response;
            try {
              response = await fetchRequest();
            } catch (error) {
              const transientNetworkError = error instanceof TypeError || error?.name === 'NetworkError';
              if (!transientNetworkError || error?.name === 'AbortError' || attempt >= maxRetries) throw error;
              await sleep(Math.min(maxDelay, baseDelay * (2 ** attempt)));
              continue;
            }
            if (response.status !== 429 && !(response.status >= 500 && response.status <= 599)) return response;
            if (attempt >= maxRetries) return response;
            const retry = retryAfterMs(response.headers?.get?.('Retry-After'));
            if (retry !== null && retry > maxRetryAfter) return response;
            await sleep(retry === null ? Math.min(maxDelay, baseDelay * (2 ** attempt)) : retry);
          }
        })();
        inflight.set(key, pending);
        pending.finally(() => {
          if (inflight.get(key) === pending) inflight.delete(key);
        }).catch(() => {});
      }

      const response = await inflight.get(key);
      return response.clone ? response.clone() : response;
    }

    return { request };
  }

  const api = { retryAfterMs, createRequester };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') {
    api.requester = createRequester();
    window.PresetHubRequestUtils = api;
  }
})();
