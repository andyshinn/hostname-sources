import type { HostNameEntry, HostNameError, Probe, ProbeEnv } from './types.js'

export class TimeoutError extends Error {
  constructor(ms: number) {
    super(`timeout after ${ms}ms`)
    this.name = 'TimeoutError'
  }
}

/** Races `promise` against an `ms` deadline; rejects with TimeoutError if late. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(ms)), ms)
    promise.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (e) => {
        clearTimeout(timer)
        reject(e)
      },
    )
  })
}

/** Normalize any thrown value into a human-readable, inspectable reason. */
function failureReason(err: unknown, ms: number): string {
  if (err instanceof TimeoutError) return `timeout after ${ms}ms`
  const e = err as {
    timedOut?: boolean
    code?: string
    stderr?: unknown
    exitCode?: number
    message?: unknown
  }
  if (e?.timedOut) return `timeout after ${ms}ms`
  const message = typeof e?.message === 'string' ? e.message : ''
  if (e?.code === 'ENOENT' || message.includes('ENOENT')) {
    return message || 'command not found'
  }
  const stderr = typeof e?.stderr === 'string' ? e.stderr.trim() : ''
  if (stderr) return stderr
  if (typeof e?.exitCode === 'number') return `exited with code ${e.exitCode}`
  return message || 'unknown error'
}

export interface CollectOptions {
  timeout: number
  sources?: string[]
}

/**
 * Runs the platform-applicable probes concurrently. Each per-probe promise
 * NEVER rejects — it resolves to either a HostNameEntry or a HostNameError.
 */
export async function collect(
  env: ProbeEnv,
  probes: Probe[],
  opts: CollectOptions,
): Promise<{ names: HostNameEntry[]; errors: HostNameError[] }> {
  const selected = probes.filter(
    (p) =>
      p.platforms.includes(env.platform) &&
      (opts.sources === undefined || opts.sources.includes(p.source)),
  )

  const outcomes = await Promise.all(
    selected.map(async (probe): Promise<HostNameEntry | HostNameError> => {
      try {
        const raw = await withTimeout(probe.run(env, opts.timeout), opts.timeout)
        const value = raw.trim()
        if (!value) return { source: probe.source, reason: 'empty output' }
        return { value, source: probe.source, kind: probe.kind }
      } catch (err) {
        return { source: probe.source, reason: failureReason(err, opts.timeout) }
      }
    }),
  )

  const names: HostNameEntry[] = []
  const errors: HostNameError[] = []
  for (const outcome of outcomes) {
    if ('value' in outcome) names.push(outcome)
    else errors.push(outcome)
  }
  return { names, errors }
}
