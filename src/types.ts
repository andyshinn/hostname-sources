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
