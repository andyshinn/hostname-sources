import { pickCanonical } from './canonical.js'
import { collect } from './collect.js'
import { DEFAULT_PRIORITY, DEFAULT_TIMEOUT_MS } from './defaults.js'
import { PROBES } from './probes.js'
import type { HostNameOptions, HostNameResult, ProbeEnv } from './types.js'

/**
 * Internal core: runs the registry against an injected ProbeEnv. The public
 * getHostNames() supplies the real ProbeEnv; tests supply a fake one.
 */
export async function getHostNamesWith(env: ProbeEnv, opts: HostNameOptions = {}): Promise<HostNameResult> {
  const timeout = opts.timeout ?? DEFAULT_TIMEOUT_MS
  const priority = opts.priority ?? DEFAULT_PRIORITY
  const { names, errors } = await collect(env, PROBES, { timeout, sources: opts.sources })
  const canonical = pickCanonical(names, priority)
  return errors.length > 0 ? { canonical, names, errors } : { canonical, names }
}
