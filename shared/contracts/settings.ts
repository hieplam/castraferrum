// Request / response of the console-wide settings (open-in-terminal spec D10): `GET` and `PUT /settings/terminal`, and the answer of
// `POST /runs/:id/terminal`, which uses them.
import { z } from 'zod';
import { TERMINAL_APP_IDS } from '../domain/terminal-apps';

const terminalAppId = z.enum(TERMINAL_APP_IDS);

export const terminalSettingsDto = z.object({
  /** The operating system of the machine that runs the console. */
  platform: z.enum(['win32', 'darwin', 'linux']),
  /** The host name of that machine. */
  host: z.string(),
  /** The apps of the platform, in the order of spec D5. */
  apps: z.array(z.object({ id: terminalAppId, label: z.string(), found: z.boolean() })),
  app: terminalAppId,
  /** The command of every loop that has no `resumeCommand` of its own. */
  command: z.string(),
  /** The launcher of the app `custom`; empty = none. */
  launcher: z.string(),
  defaults: z.object({ app: terminalAppId, command: z.string() }),
});
export type TerminalSettingsDto = z.output<typeof terminalSettingsDto>;

/** Body of `PUT /settings/terminal`. Only the types are checked here; the service checks the rules and names each bad field. */
export const terminalSettingsBody = z.object({ app: z.string(), command: z.string(), launcher: z.string() });
export type TerminalSettingsBody = z.input<typeof terminalSettingsBody>;

/** Answer of `POST /runs/:id/terminal`: the app that opened, the machine it opened on, and the command that it runs. */
export const openedTerminalDto = z.object({ app: terminalAppId, label: z.string(), host: z.string(), command: z.string() });
export type OpenedTerminalDto = z.output<typeof openedTerminalDto>;
