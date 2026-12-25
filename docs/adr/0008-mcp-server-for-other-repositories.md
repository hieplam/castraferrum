# ADR 0008: an MCP server lets the agents of other repositories manage their loops

- Status: accepted (2026-12-25). The owner asked for it: the agent sessions of his other repositories should make, start and
  manage loops with no person doing it for them in the console.

## Context

Until now a loop was made by a person in the UI, or by a script that knew the HTTP API. An agent session in another
repository had neither: it would have to guess the address, read `docs/API.md` of a checkout that it does not work in,
and build each request by hand. The Model Context Protocol (MCP) is the way an agent client such as Claude Code takes
tools from a program, so the console gets an MCP server.

## Decision

1. **A process on stdio, not a route on the port of the console.** `bun --no-env-file scripts/mcp.mjs` is a small program that the MCP client
   starts in the folder of the other repository. It speaks MCP on stdin and stdout and calls the HTTP API of the
   running console (`CASTRAFERRUM_URL`, default `http://127.0.0.1:<LOOPS_PORT or 7070>`). The console itself does not
   change: no new route, no new way to sign in. Rejected: a `/mcp` route of the Fastify server. It would be a second
   door next to `/api`, reachable through the tunnel and the reverse proxy, and it would need its own sign-in for a
   client that cannot keep a cookie.
2. **The folder decides the repository.** The server works for the repository of its working folder: the main worktree,
   the first one of `git worktree list`, so a session in `.worktrees/<branch>` reaches the same loops (as in ADR 0007).
   `CASTRAFERRUM_REPO` names another folder. A tool reaches only the loops and runs of that repository; any other one
   answers `LOOP_NOT_IN_THIS_REPO`. `loop_create` registers the repository when the console does not know it. Rejected:
   tools over every repository of the console, because an agent of one project has no reason to stop the loop of another.
3. **The tools are the loop life cycle, and nothing that the console keeps for a person.** `repo_status`, `loop_list`,
   `loop_get`, `loop_create`, `loop_update`, `loop_start`, `loop_stop`, `loop_archive`, `loop_restore`, `run_list`,
   `run_get`, `run_logs`, `probe_set`, `probe_remove`, `schedule_preview`, `executor_list`. There is no tool to ratify a
   gate job, queue a pull request, accept or refuse a goal card, turn the gate on or off, delete a repo or change the
   settings. `tests/api/mcp-server.test.ts` holds the exact list, so a new tool is a decision that a test shows.
4. **No MCP library.** A server that only has tools needs four methods (`initialize`, `ping`, `tools/list`,
   `tools/call`) over lines of JSON-RPC. `mcp/protocol.ts` writes them by hand, and zod (already a dependency) turns the
   argument schemas into JSON Schema. Rejected: the official SDK, which brings an HTTP server and its packages into a
   project that counts its dependencies (`bun run audit:ratchet`) for a part that it would not use.
5. **Sign-in with the credentials of the console.** When the console answers `UNAUTHENTICATED`, the server signs in
   with `LOOPS_USERNAME` and `LOOPS_PASSWORD` (its environment, or the `.env` file of the checkout, which every program
   of the user can read already) and keeps the session cookie in memory.

6. **HTTP too, on a loopback port of its own** (the owner asked for both transports on 2026-12-25). `mcp/http.ts` is
   the Streamable HTTP transport in its plainest form: a client posts one JSON-RPC message to
   `/mcp?repo=<absolute path>` and gets one JSON answer, with no stream and no session. The console starts the listener
   with `--mcp-port` (`LOOPS_MCP_PORT`, off by default); `bun scripts/mcp.mjs --http` runs the same listener alone. It
   always binds `127.0.0.1` and refuses a Host or an Origin that is not a loopback name, so neither the network, the
   tunnel, the reverse proxy nor a web page reaches it. It calls the API as the stdio process does and signs in with the
   credentials of the console. The route on the port of the console stays rejected, for the reason of decision 1. Over
   HTTP the server cannot see the working folder, so the address names the repository; the tools and the scope rule are
   the same.

## Consequences

- With `--mcp-port`, a program of this machine reaches the loop tools with no sign-in of its own, also when the console
  has one. Such a program can read the `.env` file with the credentials already, so the port opens nothing new for it;
  the sign-in still guards every way in from another machine. The `repo` of the address is what the client says it is:
  the scope keeps an agent on its own loops, and it is not a wall between programs of one user.

- The MCP server gives an agent no power that it did not have. A session on this machine could always call the API with
  `curl`, and a loop run has full permissions in its repository. The server makes the right calls easy and the calls
  for a person absent; it is not a security boundary. The merge guard and the review tool profile stay the limits of a
  run: the guard matches `mcp__*` tools by name, and none of these tools carries one of its words.
- A loop run of a repository that has the server in its MCP settings gets the tools too. A run can so stop its own
  loop, or make another loop. Each loop that an agent makes still shows in the console, where a person can stop it.
- `mcp/` is a new entry folder with its own layer rule (`mcp-http-client-only`): it shares only `shared/` with the
  console. A change of a contract that a tool uses fails `bun run typecheck`.
- The server needs a running console. With none, each tool answers `CONSOLE_UNREACHABLE` with the command that starts it.
