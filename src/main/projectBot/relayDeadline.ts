// For native identity lookup, approval sheets and worker preparation. A late external
// answer never resumes the dispatch, even if its provider ignored the cancellation signal.
export async function withRelayDeadline<T>(
  parent: AbortSignal, timeoutMs: number, operation: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  if (parent.aborted || !Number.isFinite(timeoutMs) || timeoutMs <= 0)
    throw new Error('Native operation unavailable')
  const child = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  try {
    return await new Promise<T>((resolve, reject) => {
      abort = () => {
        child.abort()
        reject(new Error('Native operation cancelled or expired'))
      }
      parent.addEventListener('abort', abort, { once: true })
      timer = setTimeout(abort, timeoutMs)
      timer.unref?.()
      // Attach both handlers so that a provider rejecting after timeout cannot surface as
      // an unhandled rejection. Do not retry a pending identity check or reopen a sheet.
      operation(child.signal).then(resolve, reject)
    })
  } finally {
    clearTimeout(timer)
    if (abort) parent.removeEventListener('abort', abort)
  }
}
