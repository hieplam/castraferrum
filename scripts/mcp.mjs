#!/usr/bin/env -S bun --no-env-file
// The MCP server of the console (ADR 0008, README "Let agents manage loops"). An MCP client starts it in the folder of another
// repository: `bun --no-env-file <this checkout>/scripts/mcp.mjs`, so the caller needs no package of its own. Without the flag, Bun
// reads the .env of that other repository into the environment, where LOOPS_ and CASTRAFERRUM_ variables win over the ones of the console.
if (process.versions.bun === undefined) {
  console.error('castraferrum mcp: this server runs on Bun. Change the command of the MCP client to: bun --no-env-file <castraferrum checkout>/scripts/mcp.mjs');
  process.exit(1);
}

await import('../mcp/main.ts');
