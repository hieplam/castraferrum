// Console-wide settings (open-in-terminal spec D10): the terminal app, the default resume command and the custom launcher.
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { terminalSettingsBody, terminalSettingsDto } from '../../shared/contracts/settings';
import type { SettingsService } from '../services/contracts';

export type SettingsRouteDeps = { settings: SettingsService };

export const settingsRoutes: FastifyPluginAsyncZod<SettingsRouteDeps> = async (app, { settings }) => {
  app.get('/api/settings/terminal', { schema: { response: { 200: terminalSettingsDto } } }, async () => settings.terminal());

  app.put('/api/settings/terminal', { schema: { body: terminalSettingsBody, response: { 200: terminalSettingsDto } } }, async (req) => settings.saveTerminal(req.body));
};
