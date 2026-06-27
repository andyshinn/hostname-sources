import { hostname } from 'node:os'
import { describe, expect, it } from 'vitest'
import { getCanonicalHostName, getHostNames } from '../src/index.js'

describe('public API (real OS)', () => {
  it('always includes an os.hostname entry equal to node os.hostname()', async () => {
    const result = await getHostNames()
    const entry = result.names.find((n) => n.source === 'os.hostname')
    expect(entry?.value).toBe(hostname())
  })

  it('computes a non-null canonical (os.hostname is the guaranteed fallback)', async () => {
    const result = await getHostNames()
    expect(typeof result.canonical).toBe('string')
    expect(result.canonical).not.toBeNull()
  })

  it('getCanonicalHostName matches getHostNames().canonical', async () => {
    // Generous timeout so no probe times out differently between the two
    // independent probe passes — keeps the comparison deterministic.
    const opts = { timeout: 10_000 }
    const result = await getHostNames(opts)
    expect(await getCanonicalHostName(opts)).toBe(result.canonical)
  })

  it('never throws even with an absurdly short timeout', async () => {
    const result = await getHostNames({ timeout: 1 })
    // os.hostname is a no-spawn probe, so it still resolves; spawned probes may
    // time out and land in errors — but nothing throws.
    expect(result.names.some((n) => n.source === 'os.hostname')).toBe(true)
  })
})
