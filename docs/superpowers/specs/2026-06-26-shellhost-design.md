# shellhost — Design

**Date:** 2026-06-26
**Status:** Approved (brainstorming complete; ready for implementation plan)

## 1. Purpose

`shellhost` is a Node.js-only, ESM, strict-TypeScript library that probes every
native way to obtain a machine's hostname on macOS, Linux, and Windows, collects
each result into a structured list (with provenance), and computes a single
**canonical** pick from a documented, overridable priority order.

Consumers get the full list of candidate names to choose from, plus one
canonical name chosen for them. The library **never throws for a missing or
failing source** — failures are silent and inspectable via an `errors` array.

### Why

A machine has several distinct "names" depending on the tool and OS, and they
frequently differ. For example, on macOS:

- `ComputerName` — friendly label shown in Sharing prefs; may contain spaces and
  punctuation (real example: `Andy's Mac Studio`). Not DNS-safe.
- `LocalHostName` — the sanitized Bonjour/mDNS name that resolves as
  `<name>.local` (real example: `Andy-Mac-Studio`). DNS-safe and reliably present.
- `HostName` — the explicitly configured DNS/FQDN name; **frequently unset**
  (`scutil --get HostName` prints `HostName: not set` to **stderr** and exits
  non-zero).

Picking "the" hostname therefore requires probing multiple sources and applying
a deliberate priority.

## 2. Scope

### In scope (v1)

- Probe the sources listed in the registry (§5) across darwin, linux, win32.
- Collect all results into `HostNameResult.names` preserving provenance and
  duplicates.
- Compute `canonical` as a pure function of collected names against an ordered,
  overridable priority list of **source IDs**.
- Record failed probes in `HostNameResult.errors` (informational; omitted when
  empty).
- Public API: `getHostNames(opts?)` and `getCanonicalHostName(opts?)`.
- Options: `priority`, `timeout`, `sources`.

### Out of scope (v1, YAGNI)

- CLI binary. (Library only.)
- Linux FQDN sources (`hostname -f`, `dnsdomainname`, `/etc/hostname`).
- Windows PowerShell / CIM FQDN sources.
- Reverse-DNS / network-derived FQDN via `node:dns`.
- Avahi `GetDomainName` probe and the `gdbus` transport — v1 ships only the
  `dbus-send` `GetHostName` / `GetHostNameFqdn` mDNS probes.
- CommonJS output. ESM only.
- Caching of results, synchronous API, value normalization beyond trimming.

The probe abstraction (§5) is designed so any of the deferred sources can be
added later as a new registry entry without touching collection or canonical
logic.

## 3. Public API

```ts
type HostKind = 'static' | 'transient' | 'pretty' | 'mdns'

interface HostNameEntry {
  value: string
  source: string   // source id, e.g. 'scutil:LocalHostName'
  kind: HostKind
}

interface HostNameError {
  source: string
  reason: string
}

interface HostNameResult {
  canonical: string | null
  names: HostNameEntry[]
  errors?: HostNameError[]   // omitted entirely when there are no errors
}

interface HostNameOptions {
  priority?: string[]   // ordered list of source ids; overrides DEFAULT_PRIORITY
  timeout?: number      // per-probe timeout in ms; default 2000
  sources?: string[]    // allowlist of source ids to run; default = all for platform
}

function getHostNames(opts?: HostNameOptions): Promise<HostNameResult>
function getCanonicalHostName(opts?: HostNameOptions): Promise<string | null>
```

`getCanonicalHostName` is a thin convenience wrapper:
`async (opts) => (await getHostNames(opts)).canonical`.

The public surface is exactly `getHostNames`, `getCanonicalHostName`, and the
exported types. Nothing else is part of the public contract.

## 4. Architecture & testability seam

Testability is achieved through **dependency injection over a `ProbeEnv`
object**, not module mocking. Everything platform-specific a probe needs is
bundled into one injected value:

```ts
type CommandRunner = (
  cmd: string,
  args: string[],
  opts: { timeout: number },
) => Promise<{ stdout: string }>

interface ProbeEnv {
  platform: NodeJS.Platform   // real: process.platform
  run: CommandRunner          // real: execa wrapper
  env: NodeJS.ProcessEnv      // real: process.env
  osHostname: () => string    // real: os.hostname
}
```

- `getHostNames()` (in `index.ts`) builds the **real** `ProbeEnv` via
  `realProbeEnv()` and delegates to internal `getHostNamesWith(env, opts)`.
- Tests import the internal units and pass a **fake** `ProbeEnv` — a chosen
  `platform`, a `run` returning canned stdout (or throwing) per command, a fake
  `env`, and a fake `osHostname`. No mocking framework, no mutation of
  `process.platform`, fully deterministic, no real OS dependency.

### Module layout

```
src/
  index.ts      // public barrel: getHostNames, getCanonicalHostName, type re-exports; builds real ProbeEnv
  types.ts      // HostKind, HostNameEntry, HostNameError, HostNameResult, HostNameOptions, ProbeEnv, Probe, CommandRunner
  defaults.ts   // DEFAULT_PRIORITY, DEFAULT_TIMEOUT_MS = 2000
  runner.ts     // execaRunner (default CommandRunner); realProbeEnv()
  probes.ts     // PROBES: Probe[] registry
  collect.ts    // collect(env, opts) -> { names, errors }; withTimeout()
  canonical.ts  // pickCanonical(names, priority) -> string | null   (pure)
  core.ts       // getHostNamesWith(env, opts) -> wires collect + pickCanonical
test/
  canonical.test.ts
  collect.test.ts
  probes.test.ts
  core.test.ts
  fixtures.ts   // fake ProbeEnv builders + canned command outputs
```

## 5. Probe registry

Each probe is a self-contained descriptor:

```ts
interface Probe {
  source: string                  // unique id, e.g. 'scutil:LocalHostName'
  platforms: NodeJS.Platform[]    // platforms this probe applies to
  kind: HostKind
  run(env: ProbeEnv): Promise<string>   // resolves the RAW value (collect trims & detects empty), or throws on failure
}
```

### v1 registry

| source id | platforms | how it runs | kind |
|---|---|---|---|
| `scutil:ComputerName` | darwin | `run('scutil', ['--get', 'ComputerName'])` | `pretty` |
| `scutil:LocalHostName` | darwin | `run('scutil', ['--get', 'LocalHostName'])` | `mdns` |
| `scutil:HostName` | darwin | `run('scutil', ['--get', 'HostName'])` | `static` |
| `hostname` | darwin, linux, win32 | `run('hostname', [])` | `transient` |
| `hostnamectl:static` | linux | `run('hostnamectl', ['--static'])` | `static` |
| `hostnamectl:transient` | linux | `run('hostnamectl', ['--transient'])` | `transient` |
| `hostnamectl:pretty` | linux | `run('hostnamectl', ['--pretty'])` | `pretty` |
| `avahi:hostname` | linux | `run('dbus-send', [...Avahi.Server.GetHostName])` → parse `string "…"` | `mdns` |
| `avahi:fqdn` | linux | `run('dbus-send', [...Avahi.Server.GetHostNameFqdn])` → parse `string "…"` | `mdns` |
| `env:COMPUTERNAME` | win32 | reads `env.COMPUTERNAME` (no shell) | `static` |
| `derived:mdns` | win32 | synthesizes `` `${COMPUTERNAME ?? os.hostname()}.local` `` (no shell) | `mdns` |
| `os.hostname` | all | `env.osHostname()` (no shell) | `transient` |

Notes:

- All shell commands pass args as **arrays** — no shell, no string
  interpolation.
- `scutil:HostName` throws on the common "not set" case (non-zero exit) and is
  routed to `errors` (§7), never `names`.
- `hostnamectl:*` throw with a spawn error on non-systemd systems (`ENOENT`) and
  are silently routed to `errors`.
- `env:COMPUTERNAME` and `os.hostname` do not spawn a process. `run` returns a
  string (e.g. `env.COMPUTERNAME ?? ''`); an empty/whitespace result is
  classified by `collect` as a probe failure (`empty output`), never `names`.
- Trimming and empty-detection are owned solely by `collect` (§7), not by
  individual probes.
- `avahi:hostname` and `avahi:fqdn` query the Avahi (Linux zeroconf/mDNS) daemon
  over the system D-Bus. Full invocation (args passed as an array, no shell):
  ```
  dbus-send --system --print-reply --dest=org.freedesktop.Avahi /
            org.freedesktop.Avahi.Server.GetHostName       # → 'miniboy'
            org.freedesktop.Avahi.Server.GetHostNameFqdn   # → 'miniboy.local'
  ```
  Reply format (validated on a real Linux+Avahi host `miniboy`):
  ```
  method return time=… sender=… -> destination=… serial=… reply_serial=2
     string "miniboy.local"
  ```
  These two probes are the **only** v1 probes that parse their output — their
  `run()` extracts the quoted value via the JS regex `/string "([^"]+)"/`
  (capture group 1), throwing if the reply can't be parsed. This is the
  JavaScript equivalent of the shell one-liner `grep -oP 'string "\K[^"]+'`;
  PCRE's `\K` (reset match start) is unsupported by JS `RegExp`, so we use a
  capture group instead. All other command probes return stdout verbatim.
- The Avahi probes fail silently (routed to `errors`) when the daemon is absent
  (common on minimal servers/containers): `dbus-send` missing → `ENOENT`; daemon
  not running → non-zero exit / D-Bus error.
- `GetDomainName` (returns `local`, a domain not a hostname) is intentionally
  **not** probed.
- `derived:mdns` is the one **synthesized** source: it does not read from any
  tool but constructs `` `${base}.local` `` from the first non-empty of
  `env.COMPUTERNAME` then `env.osHostname()`. If neither yields a non-empty
  base, `run` throws (→ `errors`) rather than emit a bare `.local`. It exists
  because Windows has no tool that returns a distinct mDNS name (the `.local`
  name is `<computername>.local` by convention) and its mDNS responder is not
  guaranteed, so the value is **unverified** — hence it is **excluded from
  `DEFAULT_PRIORITY`** (never canonical by default) and appears only in `names`
  as a pickable option. A caller may opt it in via a custom `priority`.

**Source-ID provenance.** The `source` prefix encodes where a value came from:
`scutil:`, `hostnamectl:`, `avahi:`, `env:`, the bare `hostname` / `os.hostname`,
and `derived:` for synthesized values. Consumers can filter on the prefix (e.g.
`source.startsWith('derived:')` to exclude synthesized names). Provenance is
deliberately kept in the source namespace, **not** in `kind` (which stays a pure
role), so the two dimensions never mix.

### `kind` taxonomy

`kind` is a **nominal** property of the *source* (fixed per registry entry,
not computed from the value). It describes the source's **role** — the same
dimension for every source — grounded in the systemd (`static`/`transient`/
`pretty`) and Apple (`ComputerName`/`LocalHostName`/`HostName`) vocabularies:

- `static` — the configured, persistent name set by an admin (Linux
  `hostnamectl:static`, macOS `scutil:HostName`, Windows `env:COMPUTERNAME`).
- `transient` — the effective/live name the kernel currently reports, which may
  have been set statically or at runtime (the `hostname` command,
  `hostnamectl:transient`, `os.hostname`).
- `pretty` — a free-form display label that may contain spaces and punctuation
  and is **not** DNS-safe (macOS `scutil:ComputerName`, Linux
  `hostnamectl:pretty`).
- `mdns` — the link-local Bonjour/multicast-DNS name (resolved as
  `<name>.local`). macOS `scutil:LocalHostName` (short), the Linux Avahi probes
  `avahi:hostname` (short) and `avahi:fqdn` (`.local`), and the Windows
  `derived:mdns` (synthesized `<computername>.local`). Note `derived:mdns` is the
  only `mdns` value that is synthesized rather than probed (see the
  source-provenance note above).

These four roles cover every v1 source; format concerns (is a value an FQDN?)
are intentionally left out of `kind` and can be derived from the value later if
needed.

## 6. Canonical algorithm

`pickCanonical` is pure and computed **after** collection:

```ts
function pickCanonical(names: HostNameEntry[], priority: string[]): string | null {
  for (const source of priority) {
    const hit = names.find(n => n.source === source)  // entries always have non-empty values
    if (hit) return hit.value
  }
  return null
}
```

- Strict: canonical considers **only** sources named in `priority`. A collected
  name whose source is absent from `priority` can never become canonical.
- Returns `null` when no priority source produced a value. Because the default
  priority ends in `os.hostname` (almost always present), `null` is rare in
  practice but is the correct, predictable result when nothing matches.
- Duplicate values are irrelevant here — the first priority-matching source's
  value wins; all duplicates remain in `names`.

### Default priority (`DEFAULT_PRIORITY`)

Bonjour-first. Sources absent on the current platform simply never match, so one
list works cross-platform:

```ts
const DEFAULT_PRIORITY = [
  'scutil:LocalHostName',     // macOS Bonjour/mDNS short name (DNS-safe)
  'avahi:hostname',           // Linux Avahi/mDNS short name (DNS-safe)
  'scutil:HostName',          // macOS configured FQDN, when set
  'hostnamectl:static',       // Linux static (persistent) name
  'hostname',                 // active name (macOS/Linux/Windows)
  'hostnamectl:transient',    // Linux transient/runtime name
  'avahi:fqdn',               // Linux Avahi/mDNS .local FQDN (suffixed)
  'env:COMPUTERNAME',         // Windows computer name
  'scutil:ComputerName',      // macOS pretty name (spaces/punctuation) — low
  'hostnamectl:pretty',       // Linux pretty name (spaces/punctuation) — low
  'os.hostname',              // baseline fallback — last
]
```

Rationale: the short Bonjour/mDNS names are the most reliable DNS-safe machine
names and lead — `scutil:LocalHostName` (macOS) and its Linux peer
`avahi:hostname`, which usually equals the static hostname so canonical stays a
clean **short** name on both platforms. A configured FQDN (`scutil:HostName`)
and the static/active names follow. The `.local`-suffixed `avahi:fqdn` ranks
**below** the conventional names — it stays in `names` as a listed option but
won't be preferred as canonical (so canonical isn't `.local`-suffixed on Linux
desktops). Pretty/space-allowing names sink near the bottom; `os.hostname()` is
the final fallback.

Note the synthesized `derived:mdns` (Windows `<computername>.local`) is
deliberately **absent** from `DEFAULT_PRIORITY` — it is never canonical by
default because it is unverified. It still appears in `names`, and a caller who
wants it can include `'derived:mdns'` in a custom `priority`.

## 7. Collection, concurrency & error handling

### `collect(env, { timeout, sources })`

1. **Select** probes where `platforms.includes(env.platform)`. If `sources` is
   provided, further filter to that allowlist. Selection preserves registry
   declaration order, making `names` order deterministic.
2. **Run** all selected probes concurrently with
   `Promise.allSettled(selected.map(p => withTimeout(p.run(env), timeout)))`.
3. **Classify** each settled result:
   - fulfilled, non-empty after trim → push `HostNameEntry { value, source, kind }`
   - fulfilled but empty/whitespace → push `HostNameError { source, reason: 'empty output' }`
   - rejected → push `HostNameError { source, reason }` (see reasons below)
4. Return `{ names, errors }`.

### Timeout

- `DEFAULT_TIMEOUT_MS = 2000`; overridable via `opts.timeout`. Applied
  **per-probe**.
- `withTimeout` races each probe against the timeout. Independently, the default
  execa runner is given the same `timeout` so the child process is actually
  killed (no zombie processes). Belt and suspenders: the race bounds the
  promise, the execa timeout bounds the process.
- Non-spawning probes (`env:COMPUTERNAME`, `os.hostname`) resolve effectively
  instantly and are unaffected by timeout.

### Error reasons (normalized)

- timeout → `timeout after {ms}ms`
- non-zero exit → trimmed stderr (e.g. `HostName: not set`); if stderr empty,
  `exited with code {n}`
- spawn failure → the error message (e.g. `spawn hostnamectl ENOENT`)
- empty output → `empty output`

`getHostNames` **never throws**. `errors` is omitted from the result object when
the array is empty.

### Normalization

Values are **raw, trimmed only** — never lowercased, `.local`-stripped, or
de-duplicated. Provenance is preserved: e.g. on a Mac where `LocalHostName`,
`hostname`, and `os.hostname` all yield `Andy-Mac-Studio`, `names` contains
three separate entries.

## 8. Testing strategy (Vitest)

All tests use the injected fake `ProbeEnv`; no real OS calls.

- **`canonical.test.ts`** — pure function: priority ordering, custom override,
  exhausted priority → `null`, source-not-in-priority ignored, duplicate values.
- **`collect.test.ts`** — platform selection (darwin/linux/win32 pick the right
  probes), `sources` allowlist filtering, deterministic `names` order, timeout →
  error, empty output → error, stderr → error, `ENOENT` spawn → error.
- **`probes.test.ts`** — each probe issues the correct `cmd` and **array** args
  (asserted), and parses canned stdout; includes the `scutil --get HostName`
  "not set" exit-non-zero case and `env:COMPUTERNAME` / `os.hostname`
  no-spawn behavior.
- **`core.test.ts`** — `getHostNamesWith(fakeEnv, opts)` end to end per platform:
  correct `canonical`, full `names` with provenance, `errors` presence and
  omission, and `priority` / `timeout` / `sources` overrides.

## 9. Tooling & package

- **ESM only.** `"type": "module"`; no CommonJS output.
- **Authoring:** native strict TypeScript, erasable syntax only (union types over
  enums — already the case).
- **Build:** `tsc` emits ESM `.js` + `.d.ts` to `dist/`. No bundler (single
  runtime dependency, nothing to bundle).
- **Package fields:**
  ```jsonc
  {
    "name": "shellhost",
    "version": "0.1.0",
    "type": "module",
    "license": "MIT",
    "engines": { "node": ">=20.19.0" },   // Node 20.19+ (vite dev-toolchain floor; older not supported)
    "files": ["dist"],
    "exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } }
  }
  ```
- **TS config:** `strict`, `noUncheckedIndexedAccess`, `target: ES2022`,
  `module: NodeNext`, `moduleResolution: NodeNext`, `declaration: true`,
  `outDir: dist`.
- **Dependencies:** runtime `execa` (^9.6.1) only. Dev: `typescript`, `vitest`,
  `@types/node`.
- **Scripts:** `build` (`tsc`), `test` (`vitest run`), `test:watch`
  (`vitest`), `typecheck` (`tsc --noEmit`).
- **No linter in v1** (YAGNI; easy to add later).
- **Package manager:** pnpm.

## 10. README requirements

The README must document, precisely:

- The four distinct macOS names (`ComputerName`, `LocalHostName`, `HostName`,
  plus `hostname`) and exactly what each means, including that `HostName` is
  often unset.
- The three Linux `hostnamectl` names (static, transient, pretty) and that
  non-systemd systems skip them silently.
- The Linux Avahi/mDNS probes (`avahi:hostname`, `avahi:fqdn` via `dbus-send`),
  what `.local` means, and that they're absent on minimal/server systems.
- The Windows sources (`hostname`, `COMPUTERNAME`), and the synthesized
  `derived:mdns` (`<computername>.local`) — that it is unverified, excluded from
  the default canonical pick, and listed only as an option.
- `os.hostname()` as the cross-platform baseline.
- The `kind` taxonomy, plus the **source-ID provenance** convention (prefixes
  `scutil:`/`hostnamectl:`/`avahi:`/`env:`/`derived:`) and that `derived:` marks
  synthesized values.
- The default priority list and how to override it via `opts.priority`.
- The silent-failure contract and the `errors` array semantics.

## 11. Open questions

None. All decisions are locked.
