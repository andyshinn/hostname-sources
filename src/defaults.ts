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
