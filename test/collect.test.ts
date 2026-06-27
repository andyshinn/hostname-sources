import { describe, it, expect } from 'vitest'
import { collect, withTimeout, TimeoutError } from '../src/collect.js'
import type { Probe } from '../src/types.js'
import { makeEnv } from './fixtures.js'

const value = (source: string, platforms: NodeJS.Platform[], v: string): Probe => ({
  source,
  platforms,
  kind: 'static',
  run: async () => v,
})

describe('collect — selection', () => {
  it('runs only probes whose platforms include the env platform', async () => {
    const probes = [
      value('a', ['darwin'], 'A'),
      value('b', ['linux'], 'B'),
      value('c', ['darwin', 'linux'], 'C'),
    ]
    const { names } = await collect(makeEnv({ platform: 'darwin' }), probes, {
      timeout: 100,
    })
    expect(names.map((n) => n.source)).toEqual(['a', 'c'])
  })

  it('preserves registry declaration order in names', async () => {
    const probes = [value('a', ['linux'], 'A'), value('b', ['linux'], 'B')]
    const { names } = await collect(makeEnv({ platform: 'linux' }), probes, {
      timeout: 100,
    })
    expect(names.map((n) => n.value)).toEqual(['A', 'B'])
  })

  it('honors the sources allowlist', async () => {
    const probes = [value('a', ['linux'], 'A'), value('b', ['linux'], 'B')]
    const { names } = await collect(makeEnv({ platform: 'linux' }), probes, {
      timeout: 100,
      sources: ['b'],
    })
    expect(names.map((n) => n.source)).toEqual(['b'])
  })
})

describe('collect — classification', () => {
  const linux = (run: Probe['run']): Probe => ({
    source: 's',
    platforms: ['linux'],
    kind: 'static',
    run,
  })

  it('trims values', async () => {
    const { names } = await collect(makeEnv(), [linux(async () => '  host  \n')], {
      timeout: 100,
    })
    expect(names[0]?.value).toBe('host')
  })

  it('routes empty/whitespace output to errors as "empty output"', async () => {
    const { names, errors } = await collect(makeEnv(), [linux(async () => '   ')], {
      timeout: 100,
    })
    expect(names).toEqual([])
    expect(errors).toEqual([{ source: 's', reason: 'empty output' }])
  })

  it('captures a plain rejected probe with its message', async () => {
    const { errors } = await collect(
      makeEnv(),
      [
        linux(async () => {
          throw new Error('kaboom')
        }),
      ],
      { timeout: 100 },
    )
    expect(errors).toEqual([{ source: 's', reason: 'kaboom' }])
  })

  it('maps a non-zero exit (execa-shaped) to its stderr', async () => {
    const { errors } = await collect(
      makeEnv(),
      [
        linux(async () => {
          throw Object.assign(new Error('Command failed'), {
            exitCode: 1,
            stderr: 'HostName: not set',
          })
        }),
      ],
      { timeout: 100 },
    )
    expect(errors[0]).toEqual({ source: 's', reason: 'HostName: not set' })
  })

  it('maps a non-zero exit with no stderr to "exited with code N"', async () => {
    const { errors } = await collect(
      makeEnv(),
      [
        linux(async () => {
          throw Object.assign(new Error('Command failed'), { exitCode: 3, stderr: '' })
        }),
      ],
      { timeout: 100 },
    )
    expect(errors[0]).toEqual({ source: 's', reason: 'exited with code 3' })
  })

  it('maps a missing command (ENOENT) to its message', async () => {
    const { errors } = await collect(
      makeEnv(),
      [
        linux(async () => {
          throw Object.assign(new Error('spawn hostnamectl ENOENT'), { code: 'ENOENT' })
        }),
      ],
      { timeout: 100 },
    )
    expect(errors[0]).toEqual({ source: 's', reason: 'spawn hostnamectl ENOENT' })
  })

  it('times out a hanging probe with "timeout after Nms"', async () => {
    const { errors } = await collect(
      makeEnv(),
      [linux(() => new Promise<string>(() => {}))],
      { timeout: 20 },
    )
    expect(errors[0]).toEqual({ source: 's', reason: 'timeout after 20ms' })
  })

  it('maps an execa timedOut error to "timeout after Nms"', async () => {
    const { errors } = await collect(
      makeEnv(),
      [
        linux(async () => {
          throw Object.assign(new Error('timed out'), { timedOut: true })
        }),
      ],
      { timeout: 50 },
    )
    expect(errors[0]).toEqual({ source: 's', reason: 'timeout after 50ms' })
  })
})

describe('withTimeout', () => {
  it('resolves when the promise settles before the deadline', async () => {
    await expect(withTimeout(Promise.resolve('x'), 50)).resolves.toBe('x')
  })

  it('rejects with TimeoutError when the deadline passes', async () => {
    await expect(withTimeout(new Promise<never>(() => {}), 10)).rejects.toBeInstanceOf(
      TimeoutError,
    )
  })
})
