// Builds the MCP server of one repository on a console address. The stdio process makes one; an HTTP listener makes one for
// each repository that a request names, and keeps it.
import pkg from '../package.json' with { type: 'json' };
import { ConsoleClient, type ConsoleClientOptions } from './console-client';
import { McpServer } from './protocol';
import { repoRoot } from './repo-root';
import { buildTools, instructions } from './tools';

export type ConsoleAddress = Pick<ConsoleClientOptions, 'baseUrl' | 'credentials'>;

const MAX_KEPT = 200;

/** `folder` is any folder of the repository: its root, a subfolder or a lane in `.worktrees/`. */
export function serverFactory(address: ConsoleAddress): (folder: string) => Promise<McpServer> {
  const client = new ConsoleClient(address);
  const kept = new Map<string, Promise<McpServer>>();
  return (folder) => {
    let server = kept.get(folder);
    if (!server) {
      if (kept.size >= MAX_KEPT) kept.clear();
      server = repoRoot(folder).then((repoPath) => new McpServer({ name: 'castraferrum', version: pkg.version, instructions: instructions(repoPath), tools: buildTools({ client, repoPath }) }));
      kept.set(folder, server);
    }
    return server;
  };
}
