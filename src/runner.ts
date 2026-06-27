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
