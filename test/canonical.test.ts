import { describe, it, expect } from 'vitest'
import { pickCanonical } from '../src/canonical.js'
import type { HostNameEntry } from '../src/types.js'

const entry = (source: string, value: string): HostNameEntry => ({
  source,
  value,
  kind: 'static',
})

describe('pickCanonical', () => {
  it('returns the value of the first priority source that is present', () => {
    const names = [entry('b', 'B'), entry('a', 'A')]
    expect(pickCanonical(names, ['a', 'b'])).toBe('A')
  })

  it('follows priority order, not the order of names', () => {
    const names = [entry('low', 'LOW'), entry('high', 'HIGH')]
    expect(pickCanonical(names, ['high', 'low'])).toBe('HIGH')
  })

  it('skips priority sources that produced no name', () => {
    const names = [entry('present', 'P')]
    expect(pickCanonical(names, ['absent', 'present'])).toBe('P')
  })

  it('ignores names whose source is not listed in priority', () => {
    const names = [entry('unlisted', 'U')]
    expect(pickCanonical(names, ['something-else'])).toBeNull()
  })

  it('returns null when no priority source is present', () => {
    expect(pickCanonical([], ['a', 'b'])).toBeNull()
  })

  it('returns the first matching source even when duplicate values exist', () => {
    const names = [entry('a', 'dup'), entry('b', 'dup')]
    expect(pickCanonical(names, ['b', 'a'])).toBe('dup')
  })

  it('does not mutate the inputs', () => {
    const names = [entry('a', 'A')]
    const priority = ['a']
    pickCanonical(names, priority)
    expect(names).toHaveLength(1)
    expect(priority).toEqual(['a'])
  })
})
