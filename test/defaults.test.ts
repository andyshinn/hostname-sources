import { describe, expect, it } from 'vitest'
import { DEFAULT_PRIORITY, DEFAULT_TIMEOUT_MS } from '../src/defaults.js'

describe('defaults', () => {
  it('uses a 2000ms default per-probe timeout', () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(2000)
  })

  it('leads the priority with the Bonjour/mDNS short names', () => {
    expect(DEFAULT_PRIORITY[0]).toBe('scutil:LocalHostName')
    expect(DEFAULT_PRIORITY[1]).toBe('avahi:hostname')
  })

  it('ends with os.hostname as the final fallback', () => {
    expect(DEFAULT_PRIORITY.at(-1)).toBe('os.hostname')
  })

  it('excludes the synthesized derived:mdns (never canonical by default)', () => {
    expect(DEFAULT_PRIORITY).not.toContain('derived:mdns')
  })

  it('has no duplicate entries', () => {
    expect(new Set(DEFAULT_PRIORITY).size).toBe(DEFAULT_PRIORITY.length)
  })
})
