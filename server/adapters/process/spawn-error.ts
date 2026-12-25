/**
 * The text of a program that did not start, always with the error code. Bun says `Executable not found in $PATH: "x"` and has the
 * code only as a property; the log of a run and the gate show the text alone.
 */
export function spawnErrorText(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const { code } = err as NodeJS.ErrnoException;
  return code === undefined || err.message.includes(code) ? err.message : `${code}: ${err.message}`;
}
