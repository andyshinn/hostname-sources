import type { CommandRunner, ProbeEnv } from '../src/types.js'

/** An ENOENT-shaped error like the one execa throws for a missing command. */
export function enoent(cmd: string): Error & { code: string } {
  return Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: 'ENOENT' })
}

/**
 * A fake CommandRunner keyed by `[cmd, ...args].join(' ')`. Records every call.
 * Unknown commands throw ENOENT (simulating a tool that isn't installed).
 */
export function makeRunner(
  responses: Record<string, { stdout?: string; error?: unknown }>,
): {
  run: CommandRunner
  calls: Array<{ cmd: string; args: string[]; timeout: number }>
} {
  const calls: Array<{ cmd: string; args: string[]; timeout: number }> = []
  const run: CommandRunner = async (cmd, args, { timeout }) => {
    calls.push({ cmd, args, timeout })
    const key = [cmd, ...args].join(' ')
    const response = responses[key]
    if (!response) throw enoent(cmd)
    if (response.error) throw response.error
    return { stdout: response.stdout ?? '' }
  }
  return { run, calls }
}

/** A ProbeEnv with safe defaults; override only what a test needs. */
export function makeEnv(overrides: Partial<ProbeEnv> = {}): ProbeEnv {
  return {
    platform: 'linux',
    run: async (cmd) => {
      throw enoent(cmd)
    },
    env: {},
    osHostname: () => 'fallback-host',
    ...overrides,
  }
}
