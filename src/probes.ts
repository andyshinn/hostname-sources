import type { Probe } from './types.js'

const AVAHI_BASE = [
  '--system',
  '--print-reply',
  '--dest=org.freedesktop.Avahi',
  '/',
]

/** Extract the quoted value from a `dbus-send --print-reply` reply line. */
function parseAvahi(stdout: string): string {
  const value = stdout.match(/string "([^"]+)"/)?.[1]
  if (value === undefined) {
    throw new Error('unparseable avahi reply')
  }
  return value
}

export const PROBES: Probe[] = [
  // macOS
  {
    source: 'scutil:ComputerName',
    platforms: ['darwin'],
    kind: 'pretty',
    run: async (env, timeout) =>
      (await env.run('scutil', ['--get', 'ComputerName'], { timeout })).stdout,
  },
  {
    source: 'scutil:LocalHostName',
    platforms: ['darwin'],
    kind: 'mdns',
    run: async (env, timeout) =>
      (await env.run('scutil', ['--get', 'LocalHostName'], { timeout })).stdout,
  },
  {
    source: 'scutil:HostName',
    platforms: ['darwin'],
    kind: 'static',
    run: async (env, timeout) =>
      (await env.run('scutil', ['--get', 'HostName'], { timeout })).stdout,
  },
  // macOS / Linux / Windows
  {
    source: 'hostname',
    platforms: ['darwin', 'linux', 'win32'],
    kind: 'transient',
    run: async (env, timeout) => (await env.run('hostname', [], { timeout })).stdout,
  },
  // Linux (systemd)
  {
    source: 'hostnamectl:static',
    platforms: ['linux'],
    kind: 'static',
    run: async (env, timeout) =>
      (await env.run('hostnamectl', ['--static'], { timeout })).stdout,
  },
  {
    source: 'hostnamectl:transient',
    platforms: ['linux'],
    kind: 'transient',
    run: async (env, timeout) =>
      (await env.run('hostnamectl', ['--transient'], { timeout })).stdout,
  },
  {
    source: 'hostnamectl:pretty',
    platforms: ['linux'],
    kind: 'pretty',
    run: async (env, timeout) =>
      (await env.run('hostnamectl', ['--pretty'], { timeout })).stdout,
  },
  // Linux (Avahi / mDNS via D-Bus)
  {
    source: 'avahi:hostname',
    platforms: ['linux'],
    kind: 'mdns',
    run: async (env, timeout) =>
      parseAvahi(
        (
          await env.run(
            'dbus-send',
            [...AVAHI_BASE, 'org.freedesktop.Avahi.Server.GetHostName'],
            { timeout },
          )
        ).stdout,
      ),
  },
  {
    source: 'avahi:fqdn',
    platforms: ['linux'],
    kind: 'mdns',
    run: async (env, timeout) =>
      parseAvahi(
        (
          await env.run(
            'dbus-send',
            [...AVAHI_BASE, 'org.freedesktop.Avahi.Server.GetHostNameFqdn'],
            { timeout },
          )
        ).stdout,
      ),
  },
  // Windows
  {
    source: 'env:COMPUTERNAME',
    platforms: ['win32'],
    kind: 'static',
    run: async (env) => env.env.COMPUTERNAME ?? '',
  },
  {
    source: 'derived:mdns',
    platforms: ['win32'],
    kind: 'mdns',
    run: async (env) => {
      const base = env.env.COMPUTERNAME?.trim() || env.osHostname().trim()
      if (!base) throw new Error('no base name for derived mdns')
      return `${base}.local`
    },
  },
  // All platforms (baseline)
  {
    source: 'os.hostname',
    platforms: ['darwin', 'linux', 'win32'],
    kind: 'transient',
    run: async (env) => env.osHostname(),
  },
]
