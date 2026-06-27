# hostname-sources

Probe every native way to get a machine's hostname on **macOS**, **Linux**, and
**Windows**, collect them all into one structured result (with provenance), and
pick a canonical name from a documented, overridable priority order.

`hostname-sources` **never throws** for a missing or failing source — failures are
silent and inspectable in an `errors` array.

## Vibe Coded Warning

This package was **vibe coded** — built largely with the help of an AI coding
assistant. It is tested and works for me, but it has not been battle-hardened in
production. Read the source, run it in your own environment, and **verify it does
what you need** before depending on it for anything important. Issues and PRs
welcome.

## Install

```sh
pnpm add @andyshinn/hostname-sources
```

Requires Node `>=20.19.0`. ESM only.

## Usage

```ts
import { getHostNames, getCanonicalHostName } from '@andyshinn/hostname-sources'

const result = await getHostNames()
// {
//   canonical: 'Andy-Mac-Studio',
//   names: [
//     { value: "Andy's Mac Studio", source: 'scutil:ComputerName', kind: 'pretty' },
//     { value: 'Andy-Mac-Studio',  source: 'scutil:LocalHostName', kind: 'mdns' },
//     { value: 'Andy-Mac-Studio',  source: 'hostname',             kind: 'transient' },
//     { value: 'Andy-Mac-Studio',  source: 'os.hostname',          kind: 'transient' },
//   ],
//   errors: [
//     { source: 'scutil:HostName', reason: 'HostName: not set' },
//   ],
// }

const name = await getCanonicalHostName() // 'Andy-Mac-Studio' | null
```

### Options

```ts
await getHostNames({
  priority: ['os.hostname'], // override the canonical priority (source ids)
  timeout: 500,              // per-probe timeout in ms (default 2000)
  sources: ['hostname', 'os.hostname'], // only run these probes
})
```

## Result shape

```ts
type HostKind = 'static' | 'transient' | 'pretty' | 'mdns'

interface HostNameEntry {
  value: string
  source: string // source id, e.g. 'scutil:LocalHostName'
  kind: HostKind
}

interface HostNameError {
  source: string
  reason: string
}

interface HostNameResult {
  canonical: string | null
  names: HostNameEntry[]
  errors?: HostNameError[] // omitted entirely when there are no errors
}
```

All collected names are kept — even when values duplicate — so you can see every
source that reported a given name. Values are trimmed only; never lowercased or
suffix-stripped.

## Sources

`source` ids are prefixed by where the value came from
(`scutil:` / `hostnamectl:` / `avahi:` / `env:` / `derived:`, plus the bare
`hostname` and `os.hostname`).

### macOS

| source | what it is |
| --- | --- |
| `scutil:ComputerName` | Friendly label from Sharing prefs; may contain spaces/punctuation (e.g. `Andy's Mac Studio`). **Not** DNS-safe. `kind: pretty`. |
| `scutil:LocalHostName` | The sanitized Bonjour/mDNS name resolved as `<name>.local` (e.g. `Andy-Mac-Studio`). DNS-safe and reliably present. `kind: mdns`. |
| `scutil:HostName` | The explicitly configured DNS/FQDN name. **Frequently unset** — when unset, `scutil --get HostName` prints `HostName: not set` to stderr and exits non-zero, so it lands in `errors`. `kind: static`. |
| `hostname` | The active hostname reported by the kernel. `kind: transient`. |

### Linux

| source | what it is |
| --- | --- |
| `hostnamectl:static` | The persistent hostname (`/etc/hostname`). `kind: static`. |
| `hostnamectl:transient` | The runtime hostname (may be set by DHCP/mDNS). `kind: transient`. |
| `hostnamectl:pretty` | A free-form UTF-8 display name; may be empty. `kind: pretty`. |
| `avahi:hostname` | Avahi (zeroconf/mDNS) short name via the D-Bus `GetHostName` method. `kind: mdns`. |
| `avahi:fqdn` | Avahi `.local` name via `GetHostNameFqdn` (e.g. `miniboy.local`). `kind: mdns`. |
| `hostname` | The active hostname. `kind: transient`. |

Non-systemd systems skip the `hostnamectl:*` probes silently (they land in
`errors`). Avahi probes are skipped silently when the daemon is absent (common on
minimal servers/containers).

### Windows

| source | what it is |
| --- | --- |
| `env:COMPUTERNAME` | The Windows computer name from the environment. `kind: static`. |
| `hostname` | The active hostname. `kind: transient`. |
| `derived:mdns` | **Synthesized** `<computername>.local` (from `COMPUTERNAME`, falling back to `os.hostname()`). Windows has no tool that returns a distinct mDNS name. `kind: mdns`. |

`derived:mdns` is the one *synthesized* value (not read from a tool) — its mDNS
name is **unverified**, so it is **excluded from the default canonical pick** and
appears only as a listed option. Filter it (or any synthesized source) with
`source.startsWith('derived:')`. Opt it in by passing it in a custom `priority`.

### All platforms

| source | what it is |
| --- | --- |
| `os.hostname` | Node's `os.hostname()` — the cross-platform baseline and final fallback. `kind: transient`. |

## `kind` taxonomy

`kind` describes the **role** of a source (not the value's format):

- `static` — the configured, persistent name.
- `transient` — the effective/live name the kernel reports.
- `pretty` — a free-form display label (may contain spaces; not DNS-safe).
- `mdns` — a link-local Bonjour/multicast-DNS name (`<name>.local`).

## Canonical selection

`canonical` is the value of the first source — by **source id** — present in the
priority list. The default order (Bonjour-first):

```
scutil:LocalHostName, avahi:hostname, scutil:HostName, hostnamectl:static,
hostname, hostnamectl:transient, avahi:fqdn, env:COMPUTERNAME,
scutil:ComputerName, hostnamectl:pretty, os.hostname
```

The short mDNS names lead so the canonical pick is a clean short name on every
platform; the `.local`-suffixed `avahi:fqdn` ranks low (near the end of the
default priority), while the synthesized `derived:mdns` is excluded from the
default entirely. Override the whole order with `opts.priority`. If no
priority source produced a value, `canonical` is `null`.

## License

MIT © Andy Shinn
