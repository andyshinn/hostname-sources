# shellhost Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `shellhost`, a Node.js/ESM/TypeScript library that probes every native hostname source on macOS, Linux, and Windows, collects them with provenance, and computes a canonical pick from an overridable, source-ID priority order — never throwing.

**Architecture:** Pure units behind a dependency-injected `ProbeEnv` seam (`platform`, `run`, `env`, `osHostname`). A flat probe registry declares each source; `collect()` runs the platform-applicable probes concurrently with a per-probe timeout and classifies each outcome into `names` or `errors`; `pickCanonical()` is a pure function over the collected names and a priority list. The public `getHostNames()` builds the real `ProbeEnv` and delegates to the internal `getHostNamesWith()`; tests inject a fake `ProbeEnv`, so no real OS is needed.

**Tech Stack:** TypeScript (strict, NodeNext), ESM only, `execa` (runtime), `vitest` + `tsc` (dev). pnpm.

## Global Constraints

These apply to **every** task.

- **Runtime dependency:** `execa` only. Dev deps: `typescript`, `vitest`, `@types/node`.
- **ESM only.** `package.json` `"type": "module"`; no CommonJS output.
- **Node engines:** `>=20.19.0` (Node 20.19+; older not supported). This matches the vite dev-toolchain lower bound (`^20.19.0`) — the strictest requirement under vitest 4. vite is transitive via vitest; do not add it as an explicit dev dep.
- **NodeNext modules:** every relative import MUST end in `.js` (e.g. `import { x } from './types.js'`) even though the source is `.ts`. tsc requires it; Vite/Vitest resolves `.js` → `.ts`.
- **`verbatimModuleSyntax`:** type-only imports MUST use `import type { ... }`.
- **Erasable syntax only:** no `enum`, no `namespace`, no constructor parameter-properties. Use union types and explicit field assignment.
- **No shell:** all commands run via `execa(cmd, argsArray, …)` — args as arrays, never string interpolation.
- **Never throw** out of `getHostNames` / `getHostNamesWith`; failed probes populate `errors`.
- **Per-probe timeout** default `2000` ms (`DEFAULT_TIMEOUT_MS`), overridable via `opts.timeout`.
- **Preserve provenance:** keep all `names` entries even when values duplicate; never de-duplicate. Values are trimmed only — never lowercased or suffix-stripped.
- **Source IDs are exact strings** (e.g. `scutil:LocalHostName`, `hostnamectl:static`, `avahi:hostname`, `avahi:fqdn`, `env:COMPUTERNAME`, `derived:mdns`, `os.hostname`).
- **Work on `main`.** Commit after every task. End every commit message with the trailer `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

**Spec reference:** `docs/superpowers/specs/2026-06-26-shellhost-design.md`.

---

## File Structure

```
src/
  types.ts      # HostKind, HostNameEntry, HostNameError, HostNameResult, HostNameOptions, ProbeEnv, Probe, CommandRunner
  defaults.ts   # DEFAULT_PRIORITY, DEFAULT_TIMEOUT_MS
  canonical.ts  # pickCanonical(names, priority) — pure
  collect.ts    # collect(env, probes, opts), withTimeout(), TimeoutError, failureReason()
  probes.ts     # PROBES: Probe[] registry
  core.ts       # getHostNamesWith(env, opts) — wires collect + pickCanonical (internal)
  runner.ts     # execaRunner (default CommandRunner), realProbeEnv()
  index.ts      # public barrel: getHostNames, getCanonicalHostName, type re-exports
test/
  fixtures.ts        # makeEnv(), makeRunner() helpers
  defaults.test.ts
  canonical.test.ts
  collect.test.ts
  probes.test.ts
  core.test.ts
  api.test.ts        # real-OS integration of the public API
README.md
LICENSE
package.json  tsconfig.json  tsconfig.build.json  vitest.config.ts
```

---

## Task 1: Scaffold project (config + types + defaults)

**Files:**
- Modify: `package.json`
- Create: `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`
- Create: `src/types.ts`, `src/defaults.ts`
- Test: `test/defaults.test.ts`

**Interfaces:**
- Consumes: nothing (first task).
- Produces:
  - `HostKind = 'static' | 'transient' | 'pretty' | 'mdns'`
  - `interface HostNameEntry { value: string; source: string; kind: HostKind }`
  - `interface HostNameError { source: string; reason: string }`
  - `interface HostNameResult { canonical: string | null; names: HostNameEntry[]; errors?: HostNameError[] }`
  - `interface HostNameOptions { priority?: string[]; timeout?: number; sources?: string[] }`
  - `type CommandRunner = (cmd: string, args: string[], opts: { timeout: number }) => Promise<{ stdout: string }>`
  - `interface ProbeEnv { platform: NodeJS.Platform; run: CommandRunner; env: NodeJS.ProcessEnv; osHostname: () => string }`
  - `interface Probe { source: string; platforms: NodeJS.Platform[]; kind: HostKind; run(env: ProbeEnv, timeout: number): Promise<string> }`
  - `const DEFAULT_TIMEOUT_MS = 2000`
  - `const DEFAULT_PRIORITY: string[]` (11 entries; see Step 6)

- [ ] **Step 1: Write package.json metadata, scripts, and exports (no dev deps yet)**

Replace `package.json` with (note: **no** `devDependencies` block — Step 2 adds it via pnpm so versions are pinned correctly):

```json
{
  "name": "shellhost",
  "version": "0.1.0",
  "description": "Probe every native hostname source on macOS, Linux, and Windows; collect them with provenance and pick a canonical name.",
  "type": "module",
  "license": "MIT",
  "author": "Andy Shinn",
  "engines": { "node": ">=20.19.0" },
  "files": ["dist"],
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js"
    }
  },
  "scripts": {
    "build": "tsc -p tsconfig.build.json",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "execa": "^9.6.1"
  }
}
```

- [ ] **Step 2: Install dev dependencies**

```bash
pnpm add -D typescript vitest @types/node
```
Expected: pnpm appends a `devDependencies` block (with concrete pinned versions) and updates `pnpm-lock.yaml`; all the metadata/scripts/exports fields from Step 1 are preserved; `execa` remains under `dependencies`.

- [ ] **Step 3: Create tsconfig.json (typecheck config — covers src + test)**

`tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022"],
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "verbatimModuleSyntax": true,
    "declaration": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true
  },
  "include": ["src", "test"]
}
```

- [ ] **Step 4: Create tsconfig.build.json (emit config — src only)**

`tsconfig.build.json`:
```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist",
    "noEmit": false
  },
  "include": ["src"],
  "exclude": ["test"]
}
```

- [ ] **Step 5: Create vitest.config.ts**

`vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
  },
})
```

- [ ] **Step 6: Create src/types.ts**

`src/types.ts`:
```ts
export type HostKind = 'static' | 'transient' | 'pretty' | 'mdns'

export interface HostNameEntry {
  value: string
  source: string
  kind: HostKind
}

export interface HostNameError {
  source: string
  reason: string
}

export interface HostNameResult {
  canonical: string | null
  names: HostNameEntry[]
  errors?: HostNameError[]
}

export interface HostNameOptions {
  /** Ordered list of source ids; overrides DEFAULT_PRIORITY. */
  priority?: string[]
  /** Per-probe timeout in ms; default DEFAULT_TIMEOUT_MS. */
  timeout?: number
  /** Allowlist of source ids to run; default = all for the platform. */
  sources?: string[]
}

export type CommandRunner = (
  cmd: string,
  args: string[],
  opts: { timeout: number },
) => Promise<{ stdout: string }>

export interface ProbeEnv {
  platform: NodeJS.Platform
  run: CommandRunner
  env: NodeJS.ProcessEnv
  osHostname: () => string
}

export interface Probe {
  source: string
  platforms: NodeJS.Platform[]
  kind: HostKind
  /** Resolves the RAW value (collect trims & detects empty), or throws on failure. */
  run(env: ProbeEnv, timeout: number): Promise<string>
}
```

- [ ] **Step 7: Write the failing test for defaults**

`test/defaults.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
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
```

- [ ] **Step 8: Run the test to verify it fails**

Run: `pnpm test`
Expected: FAIL — cannot resolve `../src/defaults.js` (module does not exist yet).

- [ ] **Step 9: Create src/defaults.ts**

`src/defaults.ts`:
```ts
export const DEFAULT_TIMEOUT_MS = 2000

export const DEFAULT_PRIORITY: string[] = [
  'scutil:LocalHostName', // macOS Bonjour/mDNS short name (DNS-safe)
  'avahi:hostname', // Linux Avahi/mDNS short name (DNS-safe)
  'scutil:HostName', // macOS configured FQDN, when set
  'hostnamectl:static', // Linux static (persistent) name
  'hostname', // active name (macOS/Linux/Windows)
  'hostnamectl:transient', // Linux transient/runtime name
  'avahi:fqdn', // Linux Avahi/mDNS .local FQDN (suffixed)
  'env:COMPUTERNAME', // Windows computer name
  'scutil:ComputerName', // macOS pretty name (spaces/punctuation) — low
  'hostnamectl:pretty', // Linux pretty name (spaces/punctuation) — low
  'os.hostname', // baseline fallback — last
]
```

- [ ] **Step 10: Run the test to verify it passes**

Run: `pnpm test`
Expected: PASS — `test/defaults.test.ts` 5 passed.

- [ ] **Step 11: Typecheck**

Run: `pnpm typecheck`
Expected: no output, exit 0.

- [ ] **Step 12: Commit**

```bash
git add package.json pnpm-lock.yaml tsconfig.json tsconfig.build.json vitest.config.ts src/types.ts src/defaults.ts test/defaults.test.ts
git commit -m "feat: scaffold shellhost (config, types, defaults)" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: canonical.ts (pickCanonical)

**Files:**
- Create: `src/canonical.ts`
- Test: `test/canonical.test.ts`

**Interfaces:**
- Consumes: `HostNameEntry` from `./types.js`.
- Produces: `function pickCanonical(names: HostNameEntry[], priority: string[]): string | null`.

- [ ] **Step 1: Write the failing test**

`test/canonical.test.ts`:
```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test test/canonical.test.ts`
Expected: FAIL — cannot resolve `../src/canonical.js`.

- [ ] **Step 3: Write the implementation**

`src/canonical.ts`:
```ts
import type { HostNameEntry } from './types.js'

/**
 * Pure: returns the value of the first source in `priority` that produced a
 * name, or null if none did. Considers ONLY sources listed in `priority`.
 */
export function pickCanonical(
  names: HostNameEntry[],
  priority: string[],
): string | null {
  for (const source of priority) {
    const hit = names.find((n) => n.source === source)
    if (hit) return hit.value
  }
  return null
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test test/canonical.test.ts`
Expected: PASS — 7 passed.

- [ ] **Step 5: Typecheck and commit**

```bash
pnpm typecheck
git add src/canonical.ts test/canonical.test.ts
git commit -m "feat: add pickCanonical pure selection" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```
Expected: typecheck exit 0.

---

## Task 3: collect.ts (collect + withTimeout + failureReason) and test fixtures

**Files:**
- Create: `src/collect.ts`
- Create: `test/fixtures.ts`
- Test: `test/collect.test.ts`

**Interfaces:**
- Consumes: `Probe`, `ProbeEnv`, `HostNameEntry`, `HostNameError` from `./types.js`.
- Produces:
  - `class TimeoutError extends Error` (message `timeout after {ms}ms`)
  - `function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T>`
  - `interface CollectOptions { timeout: number; sources?: string[] }`
  - `function collect(env: ProbeEnv, probes: Probe[], opts: CollectOptions): Promise<{ names: HostNameEntry[]; errors: HostNameError[] }>`
  - Test helpers in `test/fixtures.ts`:
    - `function makeEnv(overrides?: Partial<ProbeEnv>): ProbeEnv` (defaults: `platform: 'linux'`, a `run` that throws `ENOENT`, `env: {}`, `osHostname: () => 'fallback-host'`)
    - `function makeRunner(responses: Record<string, { stdout?: string; error?: unknown }>): { run: CommandRunner; calls: Array<{ cmd: string; args: string[]; timeout: number }> }` — keyed by `[cmd, ...args].join(' ')`; unknown keys throw an `ENOENT`-shaped error.

- [ ] **Step 1: Create the test fixtures**

`test/fixtures.ts`:
```ts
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
```

- [ ] **Step 2: Write the failing test**

`test/collect.test.ts`:
```ts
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
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm test test/collect.test.ts`
Expected: FAIL — cannot resolve `../src/collect.js`.

- [ ] **Step 4: Write the implementation**

`src/collect.ts`:
```ts
import type { HostNameEntry, HostNameError, Probe, ProbeEnv } from './types.js'

export class TimeoutError extends Error {
  constructor(ms: number) {
    super(`timeout after ${ms}ms`)
    this.name = 'TimeoutError'
  }
}

/** Races `promise` against an `ms` deadline; rejects with TimeoutError if late. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(ms)), ms)
    promise.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (e) => {
        clearTimeout(timer)
        reject(e)
      },
    )
  })
}

/** Normalize any thrown value into a human-readable, inspectable reason. */
function failureReason(err: unknown, ms: number): string {
  if (err instanceof TimeoutError) return `timeout after ${ms}ms`
  const e = err as {
    timedOut?: boolean
    code?: string
    stderr?: unknown
    exitCode?: number
    message?: unknown
  }
  if (e?.timedOut) return `timeout after ${ms}ms`
  const message = typeof e?.message === 'string' ? e.message : ''
  if (e?.code === 'ENOENT' || message.includes('ENOENT')) {
    return message || 'command not found'
  }
  const stderr = typeof e?.stderr === 'string' ? e.stderr.trim() : ''
  if (stderr) return stderr
  if (typeof e?.exitCode === 'number') return `exited with code ${e.exitCode}`
  return message || 'unknown error'
}

export interface CollectOptions {
  timeout: number
  sources?: string[]
}

/**
 * Runs the platform-applicable probes concurrently. Each per-probe promise
 * NEVER rejects — it resolves to either a HostNameEntry or a HostNameError.
 */
export async function collect(
  env: ProbeEnv,
  probes: Probe[],
  opts: CollectOptions,
): Promise<{ names: HostNameEntry[]; errors: HostNameError[] }> {
  const selected = probes.filter(
    (p) =>
      p.platforms.includes(env.platform) &&
      (opts.sources === undefined || opts.sources.includes(p.source)),
  )

  const outcomes = await Promise.all(
    selected.map(async (probe): Promise<HostNameEntry | HostNameError> => {
      try {
        const raw = await withTimeout(probe.run(env, opts.timeout), opts.timeout)
        const value = raw.trim()
        if (!value) return { source: probe.source, reason: 'empty output' }
        return { value, source: probe.source, kind: probe.kind }
      } catch (err) {
        return { source: probe.source, reason: failureReason(err, opts.timeout) }
      }
    }),
  )

  const names: HostNameEntry[] = []
  const errors: HostNameError[] = []
  for (const outcome of outcomes) {
    if ('value' in outcome) names.push(outcome)
    else errors.push(outcome)
  }
  return { names, errors }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm test test/collect.test.ts`
Expected: PASS — all collect + withTimeout cases pass.

- [ ] **Step 6: Typecheck and commit**

```bash
pnpm typecheck
git add src/collect.ts test/fixtures.ts test/collect.test.ts
git commit -m "feat: add concurrent collect with per-probe timeout and error classification" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```
Expected: typecheck exit 0.

---

## Task 4: probes.ts (registry)

**Files:**
- Create: `src/probes.ts`
- Test: `test/probes.test.ts`

**Interfaces:**
- Consumes: `Probe` from `./types.js`; runs via `ProbeEnv.run` / `ProbeEnv.env` / `ProbeEnv.osHostname`; uses `makeRunner`, `makeEnv` from `./fixtures.js`.
- Produces: `const PROBES: Probe[]` — 12 entries with the exact source ids, platforms, and kinds from the spec registry.

- [ ] **Step 1: Write the failing test**

`test/probes.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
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
  })

  it('avahi:fqdn → GetHostNameFqdn → .local name', async () => {
    const { run } = makeRunner({ [AVAHI_FQDN]: { stdout: avahiReply('miniboy.local') } })
    expect(await get('avahi:fqdn').run(makeEnv({ run }), 2000)).toBe('miniboy.local')
  })

  it('throws when the reply cannot be parsed', async () => {
    const { run } = makeRunner({ [AVAHI_SHORT]: { stdout: 'no quoted string here' } })
    await expect(get('avahi:hostname').run(makeEnv({ run }), 2000)).rejects.toThrow(
      /unparseable/i,
    )
  })
})

describe('no-spawn probes', () => {
  it('env:COMPUTERNAME returns the env var', async () => {
    const v = await get('env:COMPUTERNAME').run(
      makeEnv({ env: { COMPUTERNAME: 'DESKTOP-ABC' } }),
      2000,
    )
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
    const v = await get('derived:mdns').run(
      makeEnv({ env: {}, osHostname: () => 'fallbackhost' }),
      2000,
    )
    expect(v).toBe('fallbackhost.local')
  })

  it('throws when no base name is available', async () => {
    await expect(
      get('derived:mdns').run(makeEnv({ env: {}, osHostname: () => '' }), 2000),
    ).rejects.toThrow(/no base name/i)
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test test/probes.test.ts`
Expected: FAIL — cannot resolve `../src/probes.js`.

- [ ] **Step 3: Write the implementation**

`src/probes.ts`:
```ts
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test test/probes.test.ts`
Expected: PASS — all probe cases pass.

- [ ] **Step 5: Typecheck and commit**

```bash
pnpm typecheck
git add src/probes.ts test/probes.test.ts
git commit -m "feat: add probe registry for macOS, Linux, and Windows sources" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```
Expected: typecheck exit 0.

---

## Task 5: core.ts (getHostNamesWith)

**Files:**
- Create: `src/core.ts`
- Test: `test/core.test.ts`

**Interfaces:**
- Consumes: `HostNameOptions`, `HostNameResult`, `ProbeEnv` from `./types.js`; `DEFAULT_PRIORITY`, `DEFAULT_TIMEOUT_MS` from `./defaults.js`; `collect` from `./collect.js`; `pickCanonical` from `./canonical.js`; `PROBES` from `./probes.js`; `makeEnv`, `makeRunner` from `./fixtures.js`.
- Produces: `function getHostNamesWith(env: ProbeEnv, opts?: HostNameOptions): Promise<HostNameResult>`.

- [ ] **Step 1: Write the failing test**

`test/core.test.ts`:
```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test test/core.test.ts`
Expected: FAIL — cannot resolve `../src/core.js`.

- [ ] **Step 3: Write the implementation**

`src/core.ts`:
```ts
import type { HostNameOptions, HostNameResult, ProbeEnv } from './types.js'
import { DEFAULT_PRIORITY, DEFAULT_TIMEOUT_MS } from './defaults.js'
import { collect } from './collect.js'
import { pickCanonical } from './canonical.js'
import { PROBES } from './probes.js'

/**
 * Internal core: runs the registry against an injected ProbeEnv. The public
 * getHostNames() supplies the real ProbeEnv; tests supply a fake one.
 */
export async function getHostNamesWith(
  env: ProbeEnv,
  opts: HostNameOptions = {},
): Promise<HostNameResult> {
  const timeout = opts.timeout ?? DEFAULT_TIMEOUT_MS
  const priority = opts.priority ?? DEFAULT_PRIORITY
  const { names, errors } = await collect(env, PROBES, { timeout, sources: opts.sources })
  const canonical = pickCanonical(names, priority)
  return errors.length > 0 ? { canonical, names, errors } : { canonical, names }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test test/core.test.ts`
Expected: PASS — all macOS/Linux/Windows/options cases pass.

- [ ] **Step 5: Typecheck and commit**

```bash
pnpm typecheck
git add src/core.ts test/core.test.ts
git commit -m "feat: wire collect and pickCanonical in getHostNamesWith" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```
Expected: typecheck exit 0.

---

## Task 6: runner.ts + index.ts (real wiring + public API)

**Files:**
- Create: `src/runner.ts`
- Create: `src/index.ts`
- Test: `test/api.test.ts`

**Interfaces:**
- Consumes: `CommandRunner`, `ProbeEnv`, `HostNameOptions`, `HostNameResult` from `./types.js`; `getHostNamesWith` from `./core.js`; `execa` from `execa`; `hostname` from `node:os`.
- Produces:
  - `const execaRunner: CommandRunner`
  - `function realProbeEnv(): ProbeEnv`
  - `function getHostNames(opts?: HostNameOptions): Promise<HostNameResult>`
  - `function getCanonicalHostName(opts?: HostNameOptions): Promise<string | null>`
  - public type re-exports: `HostKind`, `HostNameEntry`, `HostNameError`, `HostNameResult`, `HostNameOptions`.

- [ ] **Step 1: Write the failing test (real-OS integration)**

`test/api.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { hostname } from 'node:os'
import { getHostNames, getCanonicalHostName } from '../src/index.js'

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
    const [canonical, result] = await Promise.all([
      getCanonicalHostName(),
      getHostNames(),
    ])
    expect(canonical).toBe(result.canonical)
  })

  it('never throws even with an absurdly short timeout', async () => {
    const result = await getHostNames({ timeout: 1 })
    // os.hostname is a no-spawn probe, so it still resolves; spawned probes may
    // time out and land in errors — but nothing throws.
    expect(result.names.some((n) => n.source === 'os.hostname')).toBe(true)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test test/api.test.ts`
Expected: FAIL — cannot resolve `../src/index.js`.

- [ ] **Step 3: Write src/runner.ts**

`src/runner.ts`:
```ts
import { hostname } from 'node:os'
import { execa } from 'execa'
import type { CommandRunner, ProbeEnv } from './types.js'

/** Default CommandRunner: execa with a kill-on-timeout, args as an array. */
export const execaRunner: CommandRunner = async (cmd, args, { timeout }) => {
  const { stdout } = await execa(cmd, args, { timeout })
  return { stdout: stdout ?? '' }
}

/** The real ProbeEnv backed by the host process. */
export function realProbeEnv(): ProbeEnv {
  return {
    platform: process.platform,
    run: execaRunner,
    env: process.env,
    osHostname: () => hostname(),
  }
}
```

- [ ] **Step 4: Write src/index.ts**

`src/index.ts`:
```ts
import type { HostNameOptions, HostNameResult } from './types.js'
import { realProbeEnv } from './runner.js'
import { getHostNamesWith } from './core.js'

/** Probe every native hostname source for this platform. Never throws. */
export async function getHostNames(
  opts: HostNameOptions = {},
): Promise<HostNameResult> {
  return getHostNamesWith(realProbeEnv(), opts)
}

/** Convenience: just the canonical pick (or null). */
export async function getCanonicalHostName(
  opts?: HostNameOptions,
): Promise<string | null> {
  return (await getHostNames(opts)).canonical
}

export type {
  HostKind,
  HostNameEntry,
  HostNameError,
  HostNameResult,
  HostNameOptions,
} from './types.js'
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm test test/api.test.ts`
Expected: PASS — runs the real probes for this OS; os.hostname always present; canonical non-null; no throws.

- [ ] **Step 6: Run the full suite and typecheck**

Run: `pnpm test`
Expected: PASS — all test files green (defaults, canonical, collect, probes, core, api).

Run: `pnpm typecheck`
Expected: exit 0.

- [ ] **Step 7: Commit**

```bash
git add src/runner.ts src/index.ts test/api.test.ts
git commit -m "feat: add execa runner and public getHostNames/getCanonicalHostName API" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 7: Docs, license, and build verification

**Files:**
- Create: `README.md`
- Create: `LICENSE`

**Interfaces:**
- Consumes: the public API from Task 6.
- Produces: published-package docs + a verified `dist/` build.

- [ ] **Step 1: Create LICENSE (MIT)**

`LICENSE`:
```
MIT License

Copyright (c) 2026 Andy Shinn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

- [ ] **Step 2: Create README.md**

`README.md`:
````markdown
# shellhost

Probe every native way to get a machine's hostname on **macOS**, **Linux**, and
**Windows**, collect them all into one structured result (with provenance), and
pick a canonical name from a documented, overridable priority order.

`shellhost` **never throws** for a missing or failing source — failures are
silent and inspectable in an `errors` array.

## Install

```sh
pnpm add shellhost
```

Requires Node `>=20.19.0`. ESM only.

## Usage

```ts
import { getHostNames, getCanonicalHostName } from 'shellhost'

const result = await getHostNames()
// {
//   canonical: 'Andy-Mac-Studio',
//   names: [
//     { value: 'Andy’s Mac Studio', source: 'scutil:ComputerName', kind: 'pretty' },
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
| `scutil:ComputerName` | Friendly label from Sharing prefs; may contain spaces/punctuation (e.g. `Andy’s Mac Studio`). **Not** DNS-safe. `kind: pretty`. |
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
platform; the `.local`-suffixed `avahi:fqdn` and the synthesized `derived:mdns`
rank low or are excluded. Override the whole order with `opts.priority`. If no
priority source produced a value, `canonical` is `null`.

## License

MIT © Andy Shinn
````

- [ ] **Step 3: Build and verify the published artifact**

Run: `pnpm build`
Expected: exit 0; emits `dist/index.js`, `dist/index.d.ts`, and the other compiled modules.

Run: `node -e "import('./dist/index.js').then(async m => { const r = await m.getHostNames(); console.log(typeof r.canonical, r.names.length) })"`
Expected: prints `string` and a positive number (the built bundle runs and probes the real OS).

Run: `ls dist/index.js dist/index.d.ts`
Expected: both files exist.

- [ ] **Step 4: Final full verification**

Run: `pnpm test && pnpm typecheck && pnpm build`
Expected: all green, exit 0.

- [ ] **Step 5: Commit**

```bash
git add README.md LICENSE
git commit -m "docs: add README and MIT license" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Notes for the implementer

- **`.js` import extensions are mandatory** under NodeNext — do not drop them, even though the files are `.ts`.
- **`dist/` is git-ignored** (see `.gitignore`) and produced by `pnpm build`; it is not committed but IS what gets published (`files: ["dist"]`).
- If `pnpm test` ever reports it cannot resolve a `.js` import to its `.ts` file, your Vite/Vitest is unusually old — upgrade vitest; modern Vite resolves `.js` → `.ts` automatically.
- The `test/api.test.ts` integration suite runs the real OS tools for whatever platform CI/dev is on. It only asserts platform-agnostic invariants (os.hostname present, canonical non-null, no throws), so it passes on macOS, Linux, and Windows alike.
