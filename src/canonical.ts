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
