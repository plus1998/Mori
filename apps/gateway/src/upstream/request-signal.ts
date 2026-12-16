/** The route owns cancellation; per-attempt timeouts must not replace it. */
export function combineSignals(parent: AbortSignal, other?: AbortSignal | null): AbortSignal {
  return !other || other === parent ? parent : AbortSignal.any([parent, other]);
}

/** Per-request wrapper, never mutate the host's shared fetch implementation. */
export type RequestFetch = typeof fetch & { readonly requestSignal?: AbortSignal };

export function bindRequestSignal(fetcher: typeof fetch, signal: AbortSignal): RequestFetch {
  const bound = (async (url, init) => {
    const effective = combineSignals(signal, init?.signal ?? (url instanceof Request ? url.signal : undefined));
    effective.throwIfAborted();
    return fetcher(url, { ...init, signal: effective });
  }) as typeof fetch;
  // Retry backoff must also be cancellable while no fetch is running.
  return Object.assign(bound, { requestSignal: signal });
}
