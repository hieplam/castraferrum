#!/usr/bin/env node
// The MCP server of the console (ADR 0008, README "Let agents manage loops"). An MCP client starts it in the folder of another
// repository: `node <this checkout>/scripts/mcp.mjs`. The import of tsx is found from this file, not from the working folder,
// so the caller needs no package of its own.
import 'tsx';

await import('../mcp/main.ts');
