import { describe, expect, it } from 'vitest'
import { PROBES } from '../src/probes.js'
import type { Probe } from '../src/types.js'
import { makeEnv, makeRunner } from './fixtures.js'

const get = (source: string): Probe => {
  const probe = PROBES.find((p) => p.source === source)
  if (!probe) throw new Error(`no probe registered for ${source}`)
  return probe
}

const avahiReply = (v: string): string =>
  `method return time=1782522550.18 sender=:1.671 -> destination=:1.1 serial=7 reply_serial=2\n   string "${v}"\n`

const AVAHI_SHORT =
  'dbus-send --system --print-reply --dest=org.freedesktop.Avahi / org.freedesktop.Avahi.Server.GetHostName'
const AVAHI_FQDN =
  'dbus-send --system --print-reply --dest=org.freedesktop.Avahi / org.freedesktop.Avahi.Server.GetHostNameFqdn'

describe('command probes issue array args (no shell) and return stdout', () => {
  it('scutil:ComputerName → scutil --get ComputerName', async () => {
    const { run, calls } = makeRunner({
      'scutil --get ComputerName': { stdout: 'Andy’s Mac Studio' },
    })
    const value = await get('scutil:ComputerName').run(makeEnv({ run }), 2000)
    expect(value).toBe('Andy’s Mac Studio')
    expect(calls[0]).toEqual({
      cmd: 'scutil',
      args: ['--get', 'ComputerName'],
      timeout: 2000,
    })
  })

  it('scutil:LocalHostName → scutil --get LocalHostName', async () => {
    const { run, calls } = makeRunner({
      'scutil --get LocalHostName': { stdout: 'Andy-Mac-Studio' },
    })
    await get('scutil:LocalHostName').run(makeEnv({ run }), 2000)
    expect(calls[0]?.args).toEqual(['--get', 'LocalHostName'])
  })

  it('scutil:HostName → scutil --get HostName', async () => {
    const { run, calls } = makeRunner({ 'scutil --get HostName': { stdout: 'x' } })
    await get('scutil:HostName').run(makeEnv({ run }), 2000)
    expect(calls[0]?.args).toEqual(['--get', 'HostName'])
  })

  it('hostname → hostname (no args)', async () => {
    const { run, calls } = makeRunner({ hostname: { stdout: 'web01' } })
    expect(await get('hostname').run(makeEnv({ run }), 2000)).toBe('web01')
    expect(calls[0]).toEqual({ cmd: 'hostname', args: [], timeout: 2000 })
  })

  it('hostnamectl:static → hostnamectl --static', async () => {
    const { run, calls } = makeRunner({ 'hostnamectl --static': { stdout: 'web01' } })
    await get('hostnamectl:static').run(makeEnv({ run }), 2000)
    expect(calls[0]?.args).toEqual(['--static'])
  })

  it('hostnamectl:transient → hostnamectl --transient', async () => {
    const { run, calls } = makeRunner({ 'hostnamectl --transient': { stdout: 'web01' } })
    await get('hostnamectl:transient').run(makeEnv({ run }), 2000)
    expect(calls[0]?.args).toEqual(['--transient'])
  })

  it('hostnamectl:pretty → hostnamectl --pretty', async () => {
    const { run, calls } = makeRunner({ 'hostnamectl --pretty': { stdout: 'Web Server' } })
    await get('hostnamectl:pretty').run(makeEnv({ run }), 2000)
    expect(calls[0]?.args).toEqual(['--pretty'])
  })
})

describe('avahi probes parse the dbus-send reply', () => {
  it('avahi:hostname → GetHostName → short name', async () => {
    const { run, calls } = makeRunner({ [AVAHI_SHORT]: { stdout: avahiReply('miniboy') } })
    expect(await get('avahi:hostname').run(makeEnv({ run }), 2000)).toBe('miniboy')
    expect(calls[0]?.cmd).toBe('dbus-send')
    expect(calls[0]?.args).toEqual([
      '--system',
      '--print-reply',
      '--dest=org.freedesktop.Avahi',
      '/',
      'org.freedesktop.Avahi.Server.GetHostName',
    ])
  })

  it('avahi:fqdn → GetHostNameFqdn → .local name', async () => {
    const { run, calls } = makeRunner({ [AVAHI_FQDN]: { stdout: avahiReply('miniboy.local') } })
    expect(await get('avahi:fqdn').run(makeEnv({ run }), 2000)).toBe('miniboy.local')
    expect(calls[0]?.args).toEqual([
      '--system',
      '--print-reply',
      '--dest=org.freedesktop.Avahi',
      '/',
      'org.freedesktop.Avahi.Server.GetHostNameFqdn',
    ])
  })

  it('throws when the reply cannot be parsed', async () => {
    const { run } = makeRunner({ [AVAHI_SHORT]: { stdout: 'no quoted string here' } })
    await expect(get('avahi:hostname').run(makeEnv({ run }), 2000)).rejects.toThrow(/unparseable/i)
  })
})

describe('no-spawn probes', () => {
  it('env:COMPUTERNAME returns the env var', async () => {
    const v = await get('env:COMPUTERNAME').run(makeEnv({ env: { COMPUTERNAME: 'DESKTOP-ABC' } }), 2000)
    expect(v).toBe('DESKTOP-ABC')
  })

  it('env:COMPUTERNAME returns "" when unset (collect classifies as empty)', async () => {
    expect(await get('env:COMPUTERNAME').run(makeEnv({ env: {} }), 2000)).toBe('')
  })

  it('os.hostname returns env.osHostname()', async () => {
    const v = await get('os.hostname').run(makeEnv({ osHostname: () => 'kernelname' }), 2000)
    expect(v).toBe('kernelname')
  })
})

describe('derived:mdns synthesizes <base>.local', () => {
  it('prefers COMPUTERNAME', async () => {
    const v = await get('derived:mdns').run(
      makeEnv({ env: { COMPUTERNAME: 'DESKTOP-ABC' }, osHostname: () => 'other' }),
      2000,
    )
    expect(v).toBe('DESKTOP-ABC.local')
  })

  it('falls back to os.hostname when COMPUTERNAME is empty', async () => {
    const v = await get('derived:mdns').run(makeEnv({ env: {}, osHostname: () => 'fallbackhost' }), 2000)
    expect(v).toBe('fallbackhost.local')
  })

  it('throws when no base name is available', async () => {
    await expect(get('derived:mdns').run(makeEnv({ env: {}, osHostname: () => '' }), 2000)).rejects.toThrow(/no base name/i)
  })
})

describe('registry metadata', () => {
  it('assigns the documented platforms and kinds', () => {
    expect(get('scutil:ComputerName')).toMatchObject({ platforms: ['darwin'], kind: 'pretty' })
    expect(get('scutil:LocalHostName')).toMatchObject({ platforms: ['darwin'], kind: 'mdns' })
    expect(get('scutil:HostName')).toMatchObject({ platforms: ['darwin'], kind: 'static' })
    expect(get('hostnamectl:static')).toMatchObject({ platforms: ['linux'], kind: 'static' })
    expect(get('hostnamectl:transient')).toMatchObject({
      platforms: ['linux'],
      kind: 'transient',
    })
    expect(get('hostnamectl:pretty')).toMatchObject({ platforms: ['linux'], kind: 'pretty' })
    expect(get('avahi:hostname')).toMatchObject({ platforms: ['linux'], kind: 'mdns' })
    expect(get('avahi:fqdn')).toMatchObject({ platforms: ['linux'], kind: 'mdns' })
    expect(get('env:COMPUTERNAME')).toMatchObject({ platforms: ['win32'], kind: 'static' })
    expect(get('derived:mdns')).toMatchObject({ platforms: ['win32'], kind: 'mdns' })
    expect(get('hostname').platforms).toEqual(['darwin', 'linux', 'win32'])
    expect(get('os.hostname').platforms).toEqual(['darwin', 'linux', 'win32'])
    expect(get('hostname').kind).toBe('transient')
    expect(get('os.hostname').kind).toBe('transient')
  })

  it('has 12 probes with unique source ids', () => {
    const ids = PROBES.map((p) => p.source)
    expect(ids).toHaveLength(12)
    expect(new Set(ids).size).toBe(12)
  })
})
