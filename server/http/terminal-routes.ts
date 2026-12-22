// Opens the session of a run in a terminal on the machine of the console (open-in-terminal spec D1, D10).
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { idParams } from '../../shared/contracts/common';
import { openedTerminalDto } from '../../shared/contracts/settings';
import type { TerminalService } from '../services/contracts';
import { requireId } from './loop-routes';

export type TerminalRouteDeps = { terminal: TerminalService };

export const terminalRoutes: FastifyPluginAsyncZod<TerminalRouteDeps> = async (app, { terminal }) => {
  app.post('/api/runs/:id/terminal', { schema: { params: idParams, response: { 200: openedTerminalDto } } }, async (req) =>
    terminal.open(requireId(req.params.id, 'RUN_NOT_FOUND')),
  );
};
