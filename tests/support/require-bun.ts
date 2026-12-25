// The tests start servers and scripts with `process.execPath`, and those are TypeScript that only Bun runs as it is. A tool that starts
// through its own launcher (`bunx vitest`, `bun run vitest`) runs on Node when the machine has one, so both test configs stop there.

/** Throws when this process is not Bun. `command` is the start of the right command line. */
export function requireBun(command: string, versions: Record<string, string | undefined> = process.versions): void {
  if (versions.bun === undefined) throw new Error(`This runs on Node, and the repository needs Bun: start it with \`${command} ...\` or a \`bun run\` script.`);
}
