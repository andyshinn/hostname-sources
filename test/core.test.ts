import { describe, it, expect } from 'vitest'
import { getHostNamesWith } from '../src/core.js'
import { makeEnv, makeRunner } from './fixtures.js'

const avahiReply = (v: string): string =>
  `method return time=1 sender=:1.1 -> destination=:1.2 serial=1 reply_serial=2\n   string "${v}"\n`
const AVAHI_SHORT =
  'dbus-send --system --print-reply --dest=org.freedesktop.Avahi / org.freedesktop.Avahi.Server.GetHostName'
const AVAHI_FQDN =
  'dbus-send --system --print-reply --dest=org.freedesktop.Avahi / org.freedesktop.Avahi.Server.GetHostNameFqdn'

describe('getHostNamesWith — macOS', () => {
  const macEnv = () =>
    makeEnv({
      platform: 'darwin',
      osHostname: () => 'Andy-Mac-Studio',
      run: makeRunner({
        'scutil --get ComputerName': { stdout: 'Andy’s Mac Studio' },
        'scutil --get LocalHostName': { stdout: 'Andy-Mac-Studio' },
        'scutil --get HostName': {
          error: Object.assign(new Error('Command failed'), {
            exitCode: 1,
            stderr: 'HostName: not set',
          }),
        },
        hostname: { stdout: 'Andy-Mac-Studio' },
      }).run,
    })

  it('picks LocalHostName as canonical and keeps all names (with duplicates)', async () => {
    const result = await getHostNamesWith(macEnv())
    expect(result.canonical).toBe('Andy-Mac-Studio')
    expect(result.names.map((n) => n.source)).toEqual([
      'scutil:ComputerName',
      'scutil:LocalHostName',
      'hostname',
      'os.hostname',
    ])
    // LocalHostName, hostname, os.hostname all equal — provenance preserved.
    expect(result.names.filter((n) => n.value === 'Andy-Mac-Studio')).toHaveLength(3)
  })

  it('routes the unset HostName to errors (never throwing)', async () => {
    const result = await getHostNamesWith(macEnv())
    expect(result.errors).toEqual([
      { source: 'scutil:HostName', reason: 'HostName: not set' },
    ])
  })
})

describe('getHostNamesWith — Linux', () => {
  it('with Avahi present, canonical is the short Avahi name and pretty(empty)→error', async () => {
    const env = makeEnv({
      platform: 'linux',
      osHostname: () => 'web01',
      run: makeRunner({
        hostname: { stdout: 'web01' },
        'hostnamectl --static': { stdout: 'web01' },
        'hostnamectl --transient': { stdout: 'web01' },
        'hostnamectl --pretty': { stdout: '' },
        [AVAHI_SHORT]: { stdout: avahiReply('web01') },
        [AVAHI_FQDN]: { stdout: avahiReply('web01.local') },
      }).run,
    })
    const result = await getHostNamesWith(env)
    expect(result.canonical).toBe('web01')
    expect(result.names.map((n) => n.source)).toEqual([
      'hostname',
      'hostnamectl:static',
      'hostnamectl:transient',
      'avahi:hostname',
      'avahi:fqdn',
      'os.hostname',
    ])
    expect(result.names.find((n) => n.source === 'avahi:fqdn')?.value).toBe('web01.local')
    expect(result.errors).toEqual([{ source: 'hostnamectl:pretty', reason: 'empty output' }])
  })

  it('on a bare box (no systemd, no Avahi) falls back to hostname and records silent errors', async () => {
    const env = makeEnv({
      platform: 'linux',
      osHostname: () => 'plainbox',
      run: makeRunner({ hostname: { stdout: 'plainbox' } }).run,
    })
    const result = await getHostNamesWith(env)
    expect(result.canonical).toBe('plainbox')
    expect(result.names.map((n) => n.source)).toEqual(['hostname', 'os.hostname'])
    expect(result.errors?.map((e) => e.source).sort()).toEqual([
      'avahi:fqdn',
      'avahi:hostname',
      'hostnamectl:pretty',
      'hostnamectl:static',
      'hostnamectl:transient',
    ])
  })
})

describe('getHostNamesWith — Windows', () => {
  const winEnv = () =>
    makeEnv({
      platform: 'win32',
      env: { COMPUTERNAME: 'DESKTOP-ABC' },
      osHostname: () => 'DESKTOP-ABC',
      run: makeRunner({ hostname: { stdout: 'DESKTOP-ABC' } }).run,
    })

  it('includes derived:mdns in names but never picks it as canonical by default', async () => {
    const result = await getHostNamesWith(winEnv())
    expect(result.names.map((n) => n.source)).toEqual([
      'hostname',
      'env:COMPUTERNAME',
      'derived:mdns',
      'os.hostname',
    ])
    expect(result.names.find((n) => n.source === 'derived:mdns')?.value).toBe(
      'DESKTOP-ABC.local',
    )
    expect(result.canonical).toBe('DESKTOP-ABC')
    expect(result.errors).toBeUndefined()
  })

  it('a custom priority can opt derived:mdns in as canonical', async () => {
    const result = await getHostNamesWith(winEnv(), { priority: ['derived:mdns'] })
    expect(result.canonical).toBe('DESKTOP-ABC.local')
  })
})

describe('getHostNamesWith — options', () => {
  it('passes opts.timeout through to the runner', async () => {
    const runner = makeRunner({ hostname: { stdout: 'h' } })
    const env = makeEnv({ platform: 'win32', osHostname: () => 'h', run: runner.run })
    await getHostNamesWith(env, { timeout: 12345 })
    expect(runner.calls.every((c) => c.timeout === 12345)).toBe(true)
  })

  it('opts.sources restricts which probes run', async () => {
    const env = makeEnv({
      platform: 'linux',
      osHostname: () => 'web01',
      run: makeRunner({ hostname: { stdout: 'web01' } }).run,
    })
    const result = await getHostNamesWith(env, { sources: ['hostname'] })
    expect(result.names.map((n) => n.source)).toEqual(['hostname'])
    expect(result.canonical).toBe('web01')
    expect(result.errors).toBeUndefined()
  })
})
