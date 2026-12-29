export function ompProviderFromSelector(selector: string | undefined): string | undefined {
  if (!selector) return undefined
  const slash = selector.indexOf('/')
  return slash > 0 ? selector.slice(0, slash) : undefined
}

export function ompLaunchProvider(selector: string | undefined, fallback: string | undefined): string | undefined {
  return ompProviderFromSelector(selector) ?? fallback
}
