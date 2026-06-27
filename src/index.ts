import type { HostNameOptions, HostNameResult } from './types.js'
import { realProbeEnv } from './runner.js'
import { getHostNamesWith } from './core.js'

/** Probe every native hostname source for this platform. Never throws. */
export async function getHostNames(
  opts: HostNameOptions = {},
): Promise<HostNameResult> {
  return getHostNamesWith(realProbeEnv(), opts)
}

/** Convenience: just the canonical pick (or null). */
export async function getCanonicalHostName(
  opts?: HostNameOptions,
): Promise<string | null> {
  return (await getHostNames(opts)).canonical
}

export type {
  HostKind,
  HostNameEntry,
  HostNameError,
  HostNameResult,
  HostNameOptions,
} from './types.js'
