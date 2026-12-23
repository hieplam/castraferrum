# Evidence: open a run's Claude session in a terminal

Plan: [2026-10-22-open-in-terminal.md](2026-10-22-open-in-terminal.md). One section for each task: commands and literal output.

## OT0

Taken after OT3, because OT0 was blocked by castraferrum#540 and castraferrum#555: this baseline therefore holds the 10 preview states of OT3 (162; 152 before OT3) and the tests of pull requests 545, 547, 548 and 557.

The machine is Linux with Node v26.15.0. The `main` SHA is fb1ca56f9041981ef3953d61f564b044bd57241c. No code changes, so Red is not applicable.

`npm run verify` on fb1ca56 ran on 2026-12-22. The coordinator of the epic ran it, not this task, and its wrapper added the last line `EXIT 0`:

```text
states with shots: 162/162
baseline check: ok
dependency-cruiser: 0 violations
arch-fixtures: 25/25 violations caught
ratchets: ok
rule-lint: ok (rule lines 18, without a check 7, new 0)
EXIT 0
```

| Count | Step | Literal result |
|---|---|---|
| unit | `npm run test:unit` | `Tests  1537 passed \| 4 skipped (1541)` |
| contract | `npm run test:contract` | `Tests  278 passed (278)` |
| api | `npm run test:api` | `Tests  486 passed \| 2 skipped (488)` |
| e2e | `npm run test:e2e` | `Running 206 tests using 1 worker`, `2 skipped`, `204 passed (10.0m)` |
| phone overflow | `npm run phone:check -- --max 0` | `phone overflow: 0/12` |
| use cases | `npm run uc-coverage -- --min 42` | `UCs with a green e2e: 43/43` |

`npm run design:states -- --design design/ds`, run by this task on fb1ca56, exit 0:

```text
states with shots: 162/162
```

## OT1

The machine is Linux with Node 26. The runs up to "After the rebase" are on main 83b37ad, before the libraries of WebKit were there.

### Red

The api file needs `shared/domain/terminal-apps.ts` (a list of ids and labels) to load, so its first run failed on that import. The output here is the run with only that file added. The one case that passed is the test of that list; it is now in `shared/domain/terminal-apps.test.ts`.

```text
$ npx vitest run --project unit shared/domain/resume-command.test.ts
 FAIL  |unit| shared/domain/resume-command.test.ts [ shared/domain/resume-command.test.ts ]
Error: Cannot find module './resume-command' imported from [...]/shared/domain/resume-command.test.ts
 Test Files  1 failed (1)
      Tests  no tests

$ npx vitest run --project api tests/api/settings-api.test.ts
 FAIL  |api| tests/api/settings-api.test.ts > GET /api/settings/terminal > an empty store answers the defaults, the apps of the platform and the host name
AssertionError: expected { status: 404, …(1) } to deeply equal { status: 200, body: { …(7) } }
+     "error": {
+       "code": "NOT_FOUND",
+       "message": "No route for GET /api/settings/terminal",
 Test Files  1 failed (1)
      Tests  18 failed | 1 passed (19)
```

### Green (1) to (3)

```text
$ npx vitest run --project unit shared/domain/resume-command.test.ts
      Tests  39 passed (39)

$ npx vitest run --project api tests/api/settings-api.test.ts tests/api/api-surface.test.ts
      Tests  71 passed (71)          (18 of settings-api, 53 of api-surface with the two new rows)
```

### Green (4): `npm run verify`

`npm run verify` cannot exit 0 on this machine while the system libraries of WebKit are missing (castraferrum#540), so each step
ran alone.

| Step of `npm run verify` | Exit | Literal result |
|---|---|---|
| `npm run design:states` | 0 | `states with shots: 152/152` |
| `npm run typecheck` | 0 | no error |
| `node scripts/lang-scan.mjs --check-baseline` | 0 | `baseline check: ok` |
| `npm run arch` | 0 | `dependency-cruiser: 0 violations`, `arch-fixtures: 25/25 violations caught` |
| `npm run ratchets -- --base main` | 0 | `ratchets: ok` |
| `npm run rule-lint -- --base main` | 0 | `rule-lint: ok (rule lines 18, without a check 7, new 0)` |
| `npm run test:unit` | 0 | `1587 passed \| 4 skipped (1591)` |
| `npm run test:contract` | 0 | `282 passed (282)`, `memory: 132 passed · postgres: 132 passed` |
| `npm run test:api` | 0 | `504 passed \| 2 skipped (506)` |
| `npm run api-smoke` | 0 | the whole life of a loop, each step checked in the database |
| `npm run build` | 0 | `✓ built` |
| `npm run test:e2e` | **1** | `WebKit does not start on this machine [...] No test ran.` `Missing: libevent-2.1-7t64 libflite1 libavif16 libmanette-0.2-0 gstreamer1.0-libav` |
| in its place: `npx playwright test --project=chromium --project=visual` | 0 | `2 skipped`, `196 passed (9.4m)` |
| `npm run phone:check -- --max 0` | 0 | `phone overflow: 0/12` |
| `npm run uc-coverage -- --min 42` | 0 | `UCs with a green e2e: 43/43` |

### A fault that the visual tests found

The first Playwright run on this branch was red and showed a real fault of this change:

```text
Error: form-conflict-light · page: 7.00 % off (98331/1404720 px)
Error: form-conflict-dark · page: 7.91 % off (111148/1404720 px)
  1 failed
  2 skipped
  195 passed (9.6m)
```

A loop saved before this change has no `resumeCommand`; its next save writes `null`, and the notice of a version conflict then named the executor as changed. Red and Green of the fix in `web/features/loop-form/form-model.ts` (`npx vitest run --project unit web/features/loop-form/loop-form.test.ts`):

```text
AssertionError: expected [ 'executor' ] to deeply equal []
      Tests  1 failed | 21 passed (22)

      Tests  22 passed (22)
```

### Stub check

| Stub | Result |
|---|---|
| the PUT route echoes the body | `Tests  16 failed \| 2 passed (18)` of settings-api: the restart case, the store case and each validation case |
| `resolveResumeCommand` returns the template | `Tests  2 failed \| 37 passed (39)`: both substitution cases |
| `checkResumeCommand` accepts every text that is not empty | `Tests  11 failed \| 28 passed (39)` |
| `resumeCommand` of the Claude config has no rule | `Tests  1 failed \| 17 passed (18)`: the loop case |

### After the rebase: Green (4)

On 6e113f4 (this branch on main fb1ca56, with the libraries of WebKit on the machine), `npm run verify`, one command, **exit 0**:

```text
states with shots: 162/162
baseline check: ok
dependency-cruiser: 0 violations
ratchets: ok
rule-lint: ok (rule lines 18, without a check 7, new 0)
      Tests  1588 passed | 4 skipped (1592)
      Tests  282 passed (282)
      Tests  506 passed | 2 skipped (508)
  2 skipped
  204 passed (9.8m)
phone overflow: 0/12
UCs with a green e2e: 43/43
```

### Before and after

Ratchet: none (new behaviour). The plan asks that no count goes down:

| Count | main 72516c5 | this branch on fb1ca56 (it also holds the tests of castraferrum#557) |
|---|---|---|
| unit | 1536 passed, 4 skipped | 1588 passed, 4 skipped |
| contract | 278 passed | 282 passed |
| api | 484 passed, 2 skipped | 506 passed, 2 skipped |
| e2e, every project | 204 passed, 2 skipped | 204 passed, 2 skipped |
| uc-coverage | 43/43 | 43/43 |

## OT2

The machine is Linux with Node 26. The commit under test is 9350f36, on main 0c56b76. After it, only this file changed.

### Red

The tests were written first; no code of this task existed.

```text
$ npx vitest run --project unit server/adapters/terminal
 FAIL  |unit| server/adapters/terminal/argv.test.ts [ server/adapters/terminal/argv.test.ts ]
Error: Cannot find module './argv' imported from [...]/server/adapters/terminal/argv.test.ts
 FAIL  |unit| server/adapters/terminal/detect.test.ts [ server/adapters/terminal/detect.test.ts ]
Error: Cannot find module './detect' imported from [...]/server/adapters/terminal/detect.test.ts
 FAIL  |unit| server/adapters/terminal/hook-launcher.test.ts [ server/adapters/terminal/hook-launcher.test.ts ]
Error: Cannot find module '../../ports/terminal-launcher' imported from [...]/server/adapters/terminal/hook-launcher.test.ts
 FAIL  |unit| server/adapters/terminal/spawn-launcher.test.ts [ server/adapters/terminal/spawn-launcher.test.ts ]
Error: Cannot find module '../../ports/terminal-launcher' imported from [...]/server/adapters/terminal/spawn-launcher.test.ts
 Test Files  4 failed (4)
      Tests  no tests

$ npx vitest run --project unit server/config.test.ts server/services/terminal-service.test.ts
Error: Cannot find module '../ports/terminal-launcher' imported from [...]/server/services/terminal-service.test.ts
AssertionError: expected undefined to be 'tests/support/fake-terminal.mjs' // Object.is equality
 Test Files  2 failed (2)
      Tests  1 failed | 57 passed (58)

$ npx vitest run --project api tests/api/terminal-api.test.ts
 FAIL  |api| tests/api/terminal-api.test.ts > POST /api/runs/:id/terminal > an ended run opens the default app in the repo folder with claude --resume <session id>
AssertionError: expected { status: 404, …(3) } to match object { status: 200, body: { …(4) } }
+       "code": "NOT_FOUND",
+       "message": "No route for POST /api/runs/50c27031-7d6a-4cf1-8303-4425b6f883ee/terminal",
 Test Files  1 failed (1)
      Tests  11 failed (11)
```

### Green (1) to (3)

```text
$ npx vitest run --project unit server/adapters/terminal server/services/terminal-service.test.ts server/config.test.ts
      Tests  104 passed (104)          (the four modules, the service, and the guard of LOOPS_TERMINAL_LAUNCHER)

$ npx vitest run --project api tests/api/terminal-api.test.ts
      Tests  11 passed (11)
```

### Green (4)

`npm run verify`, one command, **exit 0**:

```text
states with shots: 162/162
baseline check: ok
dependency-cruiser: 0 violations
arch-fixtures: 25/25 violations caught
ratchets: ok
rule-lint: ok (rule lines 18, without a check 7, new 0)
      Tests  1635 passed | 4 skipped (1639)
      Tests  282 passed (282)
      Tests  518 passed | 2 skipped (520)
  2 skipped
  204 passed (14.0m)
phone overflow: 0/12
UCs with a green e2e: 43/43
EXIT 0
```

One run before it, on the first commit of this branch, stopped at the language scan: `ABOVE BASELINE: server coupling 13 > 0`. The sample paths of the tests were in a home folder; they are in `/srv` now.

### Stub check

| Stub | Result |
|---|---|
| the launcher does nothing | `Tests  5 failed \| 6 passed (11)` of terminal-api: the first case, the saved app, `--verbose`, the reason, the real process |
| the service ignores the command of the loop | `Tests  1 failed \| 10 passed (11)`: the `--verbose` case |
| a running run is not refused | `Tests  1 failed \| 10 passed (11)`: `RUN_NOT_ENDED` |
| the shell quoting is off | `Tests  3 failed \| 43 passed (46)`: `terminal`, `iterm`, the property with a real `sh` |
| the AppleScript escaping is off | `Tests  3 failed \| 43 passed (46)`: `terminal`, `iterm`, the property |
| `wt` does not escape `;` | `Tests  2 failed \| 44 passed (46)`: the two `wt` cases |
| `osascript` is not awaited | `Tests  10 failed \| 36 passed (46)`: each reason, the hang |
| every app is found | `Tests  5 failed \| 41 passed (46)`: each case of the detection |
| `main.ts` drops `LOOPS_TERMINAL_LAUNCHER` | the case of the real server process fails (that run had a second red case, see "A flaky test of this task") |

### A flaky test of this task

A stub run showed a red case that the stub cannot touch, and the 3rd of the repeats without a stub was red too:

```text
TypeError: Cannot read properties of null (reading 'id')
 ❯ startRun tests/api/terminal-api.test.ts:65:87
```

The test read `activeRun` from the answer of Start, and a fast run has ended before that answer is made. It reads the run from the list of runs now. After that, 20 runs of the file in a row gave exit 0.

### Decisions and differences

- **D8, `stdio`:** `osascript` gets a pipe for stderr. With `ignore`, the console could not read `-1743`. Every other app has `ignore`.
- **D6, `cmd`:** the argv is `/K` and the command inside one pair of quotes, with no quoting by Node (`windowsVerbatimArguments`). Node writes a `"` as `\"`, which `cmd` does not read. `cmd` removes the outer pair, so it runs the command as D6 says.
- **D6, `wt`:** a `;` of the repo path is escaped too, because `wt` splits each argument at `;`.
- **D9:** a held run answers `RUN_NOT_ENDED` (it goes on with the same session). A session id that is not a UUID (the Mock executor) answers `RUN_HAS_NO_SESSION`.
- **D10:** `REPO_DIR_MISSING`, `TERMINAL_NOT_AVAILABLE` and `TERMINAL_FAILED` carry `details.app` and `details.host`, because the texts of OT3 name them. Custom with no launcher (the default on a machine with no known app) is `TERMINAL_NOT_AVAILABLE`.
- **D11:** the hook replaces the start of the program, not the detection. In test mode without `LOOPS_TERMINAL_LAUNCHER` the route starts nothing and answers 502, so a test that forgets the variable cannot open a window.
- **Green (2):** the cases run on `composeServer` with the option that `main.ts` fills from the variable; one more case starts the real `server/main.ts` with the variable itself. The API tests say which programs the machine has (`terminalExists`), so they give the same result on every machine; `settings-api.test.ts` uses that too and its expected values did not change.

No test opened a terminal or ran the real `claude` in this task. The argv of Windows and macOS is checked against spec D6 only; a real window there is OT8 (Windows) and the acceptance (macOS).

### Before and after

Ratchet: none (new behaviour). The plan asks for unit and api counts above OT1:

| Count | OT1 | this branch |
|---|---|---|
| unit | 1588 passed, 4 skipped | 1635 passed, 4 skipped |
| contract | 282 passed | 282 passed |
| api | 506 passed, 2 skipped | 518 passed, 2 skipped |
| e2e, every project | 204 passed, 2 skipped | 204 passed, 2 skipped |
| uc-coverage | 43/43 | 43/43 |

## OT3

The machine is Linux with Node 26. The commit under test is 3ae5b1e, before the approval of the owner; "After the approval" has the runs of d46a005.

### Red

The 10 rows are in `design/ds/STATES.md` and nothing is drawn. `npm run design:states -- --design design/ds`:

```text
  missing: loop-settings-resume-command — the preview cannot draw it (not in states.js); light shot missing; dark shot missing
  missing: run-open-terminal — the preview cannot draw it (not in states.js); light shot missing; dark shot missing
  missing: phone-run-open-terminal — the preview cannot draw it (not in states.js); light shot missing; dark shot missing
  missing: run-open-terminal-opened — the preview cannot draw it (not in states.js); light shot missing; dark shot missing
  missing: run-open-terminal-failed — the preview cannot draw it (not in states.js); light shot missing; dark shot missing
  missing: editor-resume-command — the preview cannot draw it (not in states.js); light shot missing; dark shot missing
  missing: settings-terminal — the preview cannot draw it (not in states.js); light shot missing; dark shot missing
  missing: phone-settings-terminal — the preview cannot draw it (not in states.js); light shot missing; dark shot missing
  missing: settings-terminal-custom — the preview cannot draw it (not in states.js); light shot missing; dark shot missing
  missing: settings-terminal-err — the preview cannot draw it (not in states.js); light shot missing; dark shot missing
  note: design/ds/preview/messages.js is missing (build output of shared/i18n) — run npm run design:shots -- --dry
  note: design/ds/preview/schedule.js is missing (build output of shared/domain/schedule.ts) — run npm run design:shots -- --dry
states with shots: 152/162
exit 1
```

### Green

(1) `npm run design:shots -- --design design/ds --dry`, exit 0:

```text
drawn 162 states x 2 themes, 0 problems
```

(2) `npm run design:states -- --design design/ds`: the count is up by 10, but **the exit code is 1** until the owner approves (OT4):

```text
  error: the preview sources are not the approved ones: design/APPROVED.md has sha256:fe5cc887f54f27131703c726486025a9838c0c52966b22bdc901e339aa65ad2d, the sources have sha256:4f23226aba14eeaf403b850fd561f11130f2b9105362b648785f06a002b15fa3. [...]
states with shots: 162/162
```

(3) `npm run ratchets -- --base main`, exit 0: `unknown classes: 0`, `literal styles: 0`, `css violations: 0`, `ratchets: ok`.

(4) `npx vitest run --project unit shared/i18n`: `Tests  3 passed (3)`. `vi.ts` has each of the 31 new keys.

(5) The screenshots are in the body of the pull request.

(6) `npm run verify` cannot exit 0 before the approval of OT4, nor on this machine without the libraries of WebKit (castraferrum#540). Each step ran alone:

| Step of `npm run verify` | Exit | Literal result |
|---|---|---|
| `npm run design:states` | **1** | `states with shots: 162/162`, and `error: the preview sources are not the approved ones` |
| `npm run typecheck` | 0 | no error |
| `node scripts/lang-scan.mjs --check-baseline` | 0 | `baseline check: ok` |
| `npm run arch` | 0 | `dependency-cruiser: 0 violations`, `arch-fixtures: 25/25 violations caught` |
| `npm run ratchets -- --base main` | 0 | `ratchets: ok` |
| `npm run rule-lint -- --base main` | 0 | `rule-lint: ok (rule lines 18, without a check 7, new 0)` |
| `npm run test:unit` | **1** | `1 failed \| 1535 passed \| 4 skipped (1540)`: `preview-guard.test.ts`, "the preview sources have the hash of the last entry of design/APPROVED.md" |
| `npm run test:contract` | 0 | `278 passed (278)` |
| `npm run test:api` | 0 | `484 passed \| 2 skipped (486)` |
| `npm run api-smoke` | 0 | the whole life of a loop |
| `npm run build` | 0 | `✓ built` |
| `npm run test:e2e` | **1** | `WebKit does not start on this machine [...] No test ran.` (castraferrum#540) |
| in its place: `npx playwright test --project=chromium --project=visual` | **1** | `36 failed`, `2 skipped`, `30 did not run`, `130 passed (6.5m)`. All 36 are visual tests with the error of the approval guard; no chromium test failed |
| `npm run phone:check -- --max 0` | 0 | `phone overflow: 0/12` |
| `npm run uc-coverage -- --min 42` | 0 | `UCs with a green e2e: 43/43` |

### After the approval: Green (2) and (6)

The owner approved the preview (OT4), and d46a005 records it in `design/APPROVED.md`. The libraries of WebKit are on the machine now (castraferrum#540). On d46a005:

`npm run design:states -- --design design/ds`, exit 0: `states with shots: 162/162`.

`npm run verify`, one command, **exit 0**:

```text
states with shots: 162/162
baseline check: ok
dependency-cruiser: 0 violations
ratchets: ok
rule-lint: ok (rule lines 18, without a check 7, new 0)
      Tests  1536 passed | 4 skipped (1540)
      Tests  278 passed (278)
      Tests  484 passed | 2 skipped (486)
  2 skipped
  204 passed (13.3m)
phone overflow: 0/12
UCs with a green e2e: 43/43
```

One run before it, `npx playwright test --project=chromium --project=visual` on the same commit, was red: `1 failed`, `2 skipped`, `4 did not run`, `191 passed (9.4m)`. A test server got `EADDRINUSE` for its port, while tests of another project opened and closed many ports on the machine. Its cause is in the test tool, not in this change: castraferrum#554.

### The older states do not change

- The 152 older states are the same pixel for pixel: each was drawn in both themes from `main` (8b7df90) and from this branch on one
  machine, `identical 304/304`.
- With the approval guard switched off in a throwaway worktree (one line of `tests/visual/ds/kit.ts`, not committed),
  `npx playwright test --project=visual` gives `88 passed (3.4m)`. So the approval is the only thing that keeps the visual tests red.

### Stub check

| Stub | Result |
|---|---|
| the Terminal group draws nothing | `design:shots --dry` on the 4 settings states: `drawn 4 states x 2 themes, 42 problems`, exit 1 |
| an invented class with an inline style on the run page | `unknown class .cmd-duo · inline style with a literal: "gap:8px"`, `8 problems` |
| a raw value in `.cmd-actions` | `components.css:863 length literal: gap: 8px`, `ratchets: failed` |
| `vi.ts` misses a key | `× has one key set`, `1 failed \| 2 passed (3)` |

### Before and after

| Count | main 8b7df90 | this branch |
|---|---|---|
| preview states | 152 | 162 |

## OT5

The machine is Linux with Node 26. The lane database is `loops_ot5_test` and the e2e port is 7075. The commit under test is 1bafd24, on main 7b60297 (with OT2); after it, only this file changed. The Red runs are on main f63745b.

### Red

The tests came first. After `npm run build`:

```text
$ npx playwright test --project=chromium tests/e2e/terminal.spec.ts -g settings
    Locator: getByTestId('settings-terminal-app')
    Expected: visible
    Error: element(s) not found
  4 failed

$ npx playwright test --project=visual tests/visual/ds/frame.visual.ts -g "Terminal group"
    Locator: getByTestId('settings-terminal-app')
    Expected: visible
    Error: element(s) not found
  1 failed
```

### Green (1) and (2)

```text
$ npx playwright test --project=chromium tests/e2e/terminal.spec.ts
  ✓  settings: the Terminal group saves the app and the command, and both survive a server restart
  ✓  settings: Custom shows the Launcher field, checks it and saves it
  ✓  settings: a refusal of the server shows under its field until the field changes
  ✓  settings: only the apps found are listed, and a saved app that is gone is named
  4 passed
```

In `reports/compare/ds/report.json` of the full run, `settings-terminal`, `settings-terminal-custom`, `settings-terminal-err` and `phone-settings-terminal`, light and dark, have ratio 0 in every region. The whole report: `"pairs": 320`, `"worstRatio": 0.00059`.

### Green (3): `npm run verify`

`npm run verify`, one command, **exit 0**:

```text
states with shots: 162/162
baseline check: ok
dependency-cruiser: 0 violations
ratchets: ok
rule-lint: ok (rule lines 18, without a check 7, new 0)
      Tests  1635 passed | 4 skipped (1639)
      Tests  282 passed (282)
      Tests  518 passed | 2 skipped (520)
  2 skipped
  209 passed (9.5m)
phone overflow: 0/12
UCs with a green e2e: 43/43
```

### The preview

`BUILT.settings` is `true`. Every state of the preview was drawn in both themes from main f63745b and from this branch on one machine: `identical 314/324`. The 10 that differ are `settings`, `settings-db-down`, `phone-settings`, `phone-signin-topbar` and `phone-vi-settings`, light and dark; they were shot again and `design/APPROVED.md` has the new hash with the approval of OT4 as its ground.

### Stub check

| Stub | Result |
|---|---|
| Save shows the toast and calls no API | `3 failed, 1 passed` of terminal.spec.ts: the restart case gets `"gnome-terminal"` where `"konsole"` was saved |
| Save is not the primary button | `2 failed` of the two visual tests with the Terminal group: `settings-terminal-light · page: 0.35 % off`, `phone-settings-terminal-light · page: 0.62 % off` |

### Differences from the plan, and decisions

- **The app of the e2e.** The plan says "choose PowerShell 7". The server lists the apps of its own platform, so the test picks the second one of that platform (Konsole on Linux, PowerShell 7 on Windows, Terminal on macOS) and puts fake programs for it on the server's `PATH`.
- **The visual tests** are in `frame.visual.ts` and `signin.visual.ts`, where U14 and R5 put the settings states. The server reads the apps and the host name of the machine that runs the test, so these tests answer the page's `GET /api/settings/terminal` with the values of the preview world. A read that the server refuses is passed on as it is.
- **"database down"** opens Settings once before it cuts the database, so the page holds the values, as it holds the Loops list.
- **Two older checks follow the approved group.** `layout.visual.ts` expects the caption "Terminal" between Appearance and Connection. `behaviour.visual.ts` measures a field of a `.fcell` together with its labels, as `tests/e2e/phone.spec.ts` measures every control: the approved preview draws the command input 32 px tall on the phone, and its target with the label is over 44 px.
- **Before the first answer** the page draws no group: no waiting or failed state is drawn (castraferrum#559, outside the epic).
- **An empty Launcher** shows its error only after the field was used or Save was pressed, so the explanation stays when Custom is chosen.
- **A bad text in the hidden Launcher** is not sent with another app; the saved launcher stays.
- **A refusal (400) of the server** is reached in the e2e by a forged answer, because the page checks with the same rules as the server.

### Before and after

Ratchet: e2e count and visual states above OT2.

| Count | OT2 | this branch |
|---|---|---|
| unit | 1635 passed, 4 skipped | 1635 passed, 4 skipped |
| contract | 282 passed | 282 passed |
| api | 518 passed, 2 skipped | 518 passed, 2 skipped |
| e2e, every project | 204 passed, 2 skipped | 209 passed, 2 skipped |
| image pairs compared with the preview | 312 (the 320 of this branch less the 8 new ones; not run separately) | 320 |
| uc-coverage | 43/43 | 43/43 |

## OT6

The machine is Linux with Node 26. The lane database is `loops_ot6_test` and the e2e port is 7106. The commit under test is cd25f5e, on main 7a2b039; after it, only this file changed.

### Red

The tests came first; no code of this task existed. After `npm run build`:

```text
$ npx playwright test tests/e2e/terminal.spec.ts -g editor
    Locator: getByTestId('loop-resume-command')
    Expected: "claude --resume {sessionId} --dangerously-skip-permissions"
    Error: element(s) not found
  ...
      265 |   expect(await commandOf(id)).toBe(VERBOSE);
    Expected: "claude --resume {sessionId} --verbose"
    Received: null
  4 failed

$ npx vitest run --project unit web/features/loop-form/loop-form.test.ts
     × a typed command is sent; an empty field sends none, so the loop takes the default of Settings
     × property: a saved command comes back from the editor as it was (any command that the server takes)
     × a refusal of the server lands on the field, with the text of the Terminal settings
      Tests  3 failed | 22 passed (25)
```

The second e2e failure is the fault that OT1 reported: a save in the browser cleared a `resumeCommand` that was set through the API.

The case of the long command was written after the field, for a fault of the first build (the command ran past the card):

```text
$ npx playwright test tests/e2e/terminal.spec.ts -g "long resume"
    Error: settings page at 1440 px
    Expected: 0
    Received: 1370
  1 failed
```

### Green (1) and (2)

```text
$ npx playwright test tests/e2e/terminal.spec.ts -g editor
  ✓  editor: an empty Resume command shows the default of Settings; a typed one is saved and shown, clearing it removes it
  ✓  editor: a long resume command wraps inside the loop settings, on the desktop and the phone
  ✓  editor: saving another field keeps the resume command that was set through the API
  ✓  editor: a command without {sessionId} shows the error and is not saved; a refusal of the server shows under the field
  ✓  editor: the Resume command field still works when the settings of the server cannot be read
  5 passed

$ npx playwright test --project=visual
  89 passed
```

In `reports/compare/ds/report.json` of that visual run: `"pairs": 324`, `"worstRatio": 0.00059`. `editor-resume-command` has ratio 0.00001 and `loop-settings-resume-command` ratio 0, light and dark.

### Green (3): `npm run verify`

`npm run verify`, one command, **exit 0**:

```text
states with shots: 162/162
baseline check: ok
dependency-cruiser: 0 violations
arch-fixtures: 25/25 violations caught
ratchets: ok
rule-lint: ok (rule lines 18, without a check 7, new 0)
      Tests  1638 passed | 4 skipped (1642)
      Tests  282 passed (282)
      Tests  522 passed | 2 skipped (524)
  2 skipped
  214 passed (9.1m)
phone overflow: 0/12
UCs with a green e2e: 43/43
```

### The preview

`BUILT.editor` is `true`. Every state of the preview was drawn in both themes with the switch off and on, on one machine: 282 of the 324 pictures are the same pixel for pixel. The 42 that differ are the 21 older editor states, light and dark; they were shot again and `design/APPROVED.md` has the new hash with the approval of OT4 as its ground.

### Stub check

| Stub | Result |
|---|---|
| the field is not sent in the PUT body | `3 failed, 2 passed` of the editor cases; `2 failed` of loop-form.test.ts |
| the placeholder is the factory default, not the one of Settings | `1 failed, 4 passed` |
| the settings of the loop have no row | `2 failed, 3 passed` |
| the editor does not check the field | `1 failed, 4 passed`: the error case |
| the field has no hint line | the visual test of the editor: `editor-resume-command-light · page: 0.59 % off` |
| the command is at the trailing edge of its row, as the other values | the visual test: `loop-settings-resume-command-light · page: 2.92 % off` |

### Differences from the plan, and decisions

- **The two visual states** are in the tests that U16 and U18 built: `editor-resume-command` in `form.visual.ts`, `loop-settings-resume-command` in `loop.visual.ts`. The older editor cases there now also wait for the placeholder; no check, region or limit changed.
- **A text in the field** shows the sample line or the error in place of the hint, as the Command field of Settings does (SYSTEM.md, "Terminal"). No state draws a typed field in the editor.
- **An empty field**, or one with only spaces, is not sent, so the server stores `null`.
- **Save is disabled** while the field is bad, as in Settings.
- **Before the answer of `GET /api/settings/terminal`**, or when it fails, the field has no placeholder and works; no loading or failed state is drawn (the same gap as castraferrum#559, outside the epic).
- **The settings row is not a `Cell`**: the system keeps a `span` inside `.cell-meta` on one line, so the command is the text of `.cell-meta.is-data` itself, as the preview draws it.
- **A new test id**, `error-loop-resume-command`, is in the list of SYSTEM.md.
- **The sample line** of Settings and of the editor is one function now (`web/features/settings/resume-line.ts`).

### Before and after

Ratchet: e2e count above OT5.

| Count | OT5 | this branch |
|---|---|---|
| unit | 1635 passed, 4 skipped | 1638 passed, 4 skipped |
| contract | 282 passed | 282 passed |
| api | 518 passed, 2 skipped on 1bafd24; 522 passed, 2 skipped on main 7a2b039 | 522 passed, 2 skipped |
| e2e, every project | 209 passed, 2 skipped | 214 passed, 2 skipped |
| image pairs compared with the preview | 320 | 324 |
| uc-coverage | 43/43 | 43/43 |

## OT7

The machine is Linux with Node 26. The lane database is `loops_ot7_test` and the e2e port is 7107. The commit under test is 2b24ab6, on main 2dd1473 (OT6); after it, only this file changed. The use case is UC-44, not UC-37 (castraferrum#549).

### Red

The tests came first; no code of this task existed. After `npm run build`:

```text
$ npx playwright test --project=chromium tests/e2e/terminal.spec.ts -g UC-44
    Locator: getByTestId('run-open-terminal')
    Expected: visible
    Error: element(s) not found
  2 failed

$ npx playwright test --project=visual tests/visual/ds/run.visual.ts
    Locator: getByTestId('run-open-terminal')
    Expected: visible
    Error: element(s) not found
  2 failed
  2 did not run
```

### Green (1) and (2)

```text
$ npx playwright test --project=chromium tests/e2e/terminal.spec.ts
  ✓  Open in terminal on the desktop: the loop's command or the default in the repo folder, no button while running, a failure is named and Copy command still copies @UC-44
  ✓  Open in terminal on the phone: the loop's command or the default in the repo folder, no button while running, a failure is named and Copy command still copies @UC-44
  11 passed

$ npx playwright test --project=visual
  89 passed
```

In `reports/compare/ds/report.json`: `"pairs": 332`, `"worstRatio": 0.00059`. `run-open-terminal` has ratio 0.00001; `run-open-terminal-opened`, `run-open-terminal-failed` and `phone-run-open-terminal` have ratio 0 in every region; light and dark.

### Green (3): `npm run verify`

`npm run verify`, one command, **exit 0**:

```text
states with shots: 162/162
baseline check: ok
dependency-cruiser: 0 violations
arch-fixtures: 25/25 violations caught
ratchets: ok
rule-lint: ok (rule lines 18, without a check 7, new 0)
      Tests  1648 passed | 4 skipped (1652)
      Tests  282 passed (282)
      Tests  522 passed | 2 skipped (524)
  2 skipped
  216 passed (12.9m)
phone overflow: 0/12
UCs with a green e2e: 44/44
```

### The preview

`BUILT.run` is `true`. Every state of the preview was drawn in both themes with the switch off and on, on one machine: 306 of the 324 pictures are the same pixel for pixel. The 18 that differ are nine older run states, light and dark; they were shot again and `design/APPROVED.md` has the new hash with the approval of OT4 as its ground.

### Stub check

| Stub | Result |
|---|---|
| the button shows a toast and calls no API | the fake log is empty: `Received: Array []`, the UC-44 cases fail |
| the resume block, and so the button, shows on a running run | `toHaveCount(0)` of `run-resume` receives 1 |
| the page keeps `claude --resume <id>` | the loop's own command is not on the page: the UC-44 cases fail |
| the button is not disabled while its request runs | `toBeDisabled` receives an enabled button |
| the button is not the primary one | the visual test: `run-succeeded-light · page: 0.36 % off` |

### Differences from the plan, and decisions

- **The command on the page** is the one that Open in terminal runs: the `resumeCommand` of the loop, else the command of Settings, with the session id. Copy command copies it, and its toast is `run.copiedResume`, as the approved preview draws. Until the settings are read, and when they cannot be read, the page uses the factory command; no loading or failed state is drawn (as castraferrum#559 for Settings, outside the epic).
- **The button** shows for an ended Claude run whose session id is a UUID, the rule of the server. A deleted repo folder does not hide it: the press names it (`toast.openTerminalFailed.repoMissing`).
- **`RUN_NOT_ENDED` and `RUN_HAS_NO_SESSION`** are reached only in a race. They read as every other refused action (`toast.failed` with `error.<code>`), so both got an error text in `en.ts` and `vi.ts`. Nothing new is drawn. A code with no text falls back to `error.NETWORK`, as on the sign-in page.
- **The `⋯` menu of the phone** is as before: the preview draws no new item.
- **The e2e** uses the app Custom, which every machine has, and the fake launcher. `ServerProcess.setEnv` is new, so that one server can restart with `FAKE_TERMINAL_FAIL`. The case also covers a loop with no command of its own (G3).
- **Existing checks that changed:** `tests/tools/uc-coverage.test.ts` expects 44 use cases, not 43. `claude.spec.ts` and `run.visual.ts` name the toast of Copy command by `run.copiedResume`; the text is the same.

### Before and after

Ratchet: `uc-coverage` up by one; e2e count above OT6.

| Count | OT6 | this branch |
|---|---|---|
| unit | 1638 passed, 4 skipped | 1648 passed, 4 skipped |
| contract | 282 passed | 282 passed |
| api | 522 passed, 2 skipped | 522 passed, 2 skipped |
| e2e, every project | 214 passed, 2 skipped | 216 passed, 2 skipped |
| image pairs compared with the preview | 324 | 332 |
| uc-coverage | 43/43 | 44/44 |

## OT8

Real-terminal check on Linux (castraferrum#149): Ubuntu 26.04, GNOME on Wayland, `x-terminal-emulator` -> `/usr/bin/ptyxis`;
GNOME Terminal and Konsole are not installed. Code: `main` at 0670974, `npm run build`. Every value below is copied
from command output. The host name of the machine is written as `<host>`, because this repository is public.

### Red

Not applicable to the check (castraferrum#149). The documents had no section yet:

```text
$ grep -nE "Open a session in a terminal|console_settings|SettingsRepository" README.md docs/ARCHITECTURE.md
(no output, exit 1)
```

### Setup

A second console on port 7188 with the database `loops_ot8_check_test`, and one Claude loop on the folder
`lc-fake-claude-ot8` in a scratch folder.

1. The run was made with `LOOPS_TEST_MODE=1`, where the fake Claude of the e2e tests answers for such a folder: no real
   `claude` ran, and the run got a UUID session id (743f5b1c-968f-4c00-9de5-572d7f75a79a). The Mock executor cannot do this: its session ids
   are not UUIDs, so its runs have no button. The loop was then stopped.
2. In test mode the console opens no window by design (`POST` answered 502, `test mode opens no terminal: set
   LOOPS_TERMINAL_LAUNCHER`, and no proof file appeared). So it was restarted on the same database with
   `LOOPS_MOCK_EXECUTOR=1`, without `LOOPS_TEST_MODE` and without `LOOPS_TERMINAL_LAUNCHER`: the real launcher.

The `resumeCommand` of the loop, with `<scratch>` for `/tmp/claude-1000/s/665374738870/scratchpad/ot8`:

```text
sh -c 'pwd; tty; echo {sessionId}; echo shell=$PPID' | tee <scratch>/proof.txt; until [ -e <scratch>/close ]; do sleep 1; done; exit 0
```

It waits for a flag file and ends the shell with status 0, so that each window closes by itself and no process is
killed. `tty` of this machine (uutils coreutils 0.10.0) prints no newline, so the proof file has the device and the
session id on one line.

### Open 1: the app `x-terminal-emulator`

`curl -sS -X POST http://127.0.0.1:7188/api/runs/efe70c9a-0b70-4bba-a0e7-32310dd16e9b/terminal`:

```text
{"app":"x-terminal-emulator","label":"x-terminal-emulator","host":"<host>","command":"sh -c 'pwd; tty; echo 743f5b1c-968f-4c00-9de5-572d7f75a79a; echo shell=$PPID' | tee /tmp/claude-1000/s/665374738870/scratchpad/ot8/proof.txt; until [ -e /tmp/claude-1000/s/665374738870/scratchpad/ot8/close ]; do sleep 1; done; exit 0"}
HTTP 200
```

`cat proof.txt`:

```text
/tmp/claude-1000/s/665374738870/scratchpad/ot8/lc-fake-claude-ot8
/dev/pts/2743f5b1c-968f-4c00-9de5-572d7f75a79a
shell=4032803
```

`ps -o pid,ppid,tty,args` while the window was open (console, terminal, its agent, the shell):

```text
    PID    PPID TT       COMMAND
4032494 4032493 ?        node --import tsx server/main.ts
4032728 4032494 ?        x-terminal-emulator -- bash -lc sh -c 'pwd; tty; echo 743f5b1c-968f-4c00-9de5-572d7f75a79a; echo shell=$PPID' | tee /tmp/claude-1000/s/665374738870/scratchpad/ot8/proof.txt; until [ -e /tmp/claude-1000/s/665374738870/scratchpad/ot8/close ]; do sleep 1; done; exit 0; exec bash
4032737 4032728 ?        /usr/libexec/ptyxis-agent --socket-fd=3 --rlimit-nofile=524288
4032803 4032737 pts/2    /usr/bin/bash -lc sh -c 'pwd; tty; echo 743f5b1c-968f-4c00-9de5-572d7f75a79a; echo shell=$PPID' | tee /tmp/claude-1000/s/665374738870/scratchpad/ot8/proof.txt; until [ -e /tmp/claude-1000/s/665374738870/scratchpad/ot8/close ]; do sleep 1; done; exit 0; exec bash
```

The terminal process 4032728 held the master of the device: `grep tty-index /proc/4032728/fdinfo/*` gave `tty-index: 2`.
To close the window the flag file was written. `ps -o pid,args -p 4032728,4032737,4032803` then listed no process:

```text
    PID COMMAND
[exit 1]
```

### Open 2: the app Custom

The settings held `{ "app": "custom", "launcher": "ptyxis --working-directory={cwd} -- bash -lc \"{command}; exec bash\"" }`. The same `curl`:

```text
{"app":"custom","label":"Custom","host":"<host>","command":"sh -c 'pwd; tty; echo 743f5b1c-968f-4c00-9de5-572d7f75a79a; echo shell=$PPID' | tee /tmp/claude-1000/s/665374738870/scratchpad/ot8/proof.txt; until [ -e /tmp/claude-1000/s/665374738870/scratchpad/ot8/close ]; do sleep 1; done; exit 0"}
HTTP 200
```

`cat proof.txt`:

```text
/tmp/claude-1000/s/665374738870/scratchpad/ot8/lc-fake-claude-ot8
/dev/pts/2743f5b1c-968f-4c00-9de5-572d7f75a79a
shell=4034264
```

`ps -o pid,ppid,tty,args` while the window was open (console, terminal, its agent, the shell):

```text
    PID    PPID TT       COMMAND
4032494 4032493 ?        node --import tsx server/main.ts
4034196 4032494 ?        ptyxis --working-directory=/tmp/claude-1000/s/665374738870/scratchpad/ot8/lc-fake-claude-ot8 -- bash -lc sh -c 'pwd; tty; echo 743f5b1c-968f-4c00-9de5-572d7f75a79a; echo shell=$PPID' | tee /tmp/claude-1000/s/665374738870/scratchpad/ot8/proof.txt; until [ -e /tmp/claude-1000/s/665374738870/scratchpad/ot8/close ]; do sleep 1; done; exit 0; exec bash
4034222 4034196 ?        /usr/libexec/ptyxis-agent --socket-fd=3 --rlimit-nofile=524288
4034264 4034222 pts/2    /usr/bin/bash -lc sh -c 'pwd; tty; echo 743f5b1c-968f-4c00-9de5-572d7f75a79a; echo shell=$PPID' | tee /tmp/claude-1000/s/665374738870/scratchpad/ot8/proof.txt; until [ -e /tmp/claude-1000/s/665374738870/scratchpad/ot8/close ]; do sleep 1; done; exit 0; exec bash
```

The terminal process 4034196 held the master of the device: `grep tty-index /proc/4034196/fdinfo/*` gave `tty-index: 2`.
To close the window the flag file was written. `ps -o pid,args -p 4034196,4034222,4034264` then listed no process:

```text
    PID COMMAND
[exit 1]
```

### Open 3: the button on the run page

Playwright (Chromium, 1440 x 900) pressed **Open in terminal** on the run page, with the app `x-terminal-emulator`. Output: the button, the command on the page, the API answer and the toast.

```text
{"label":"Open in terminal","command":"sh -c 'pwd; tty; echo 743f5b1c-968f-4c00-9de5-572d7f75a79a; echo shell=$PPID' | tee /tmp/claude-1000/s/665374738870/scratchpad/ot8/proof.txt; until [ -e /tmp/claude-1000/s/665374738870/scratchpad/ot8/close ]; do sleep 1; done; exit 0","status":200,"body":"{\"app\":\"x-terminal-emulator\",\"label\":\"x-terminal-emulator\",\"host\":\"<host>\",\"command\":\"sh -c 'pwd; tty; echo 743f5b1c-968f-4c00-9de5-572d7f75a79a; echo shell=$PPID' | tee /tmp/claude-1000/s/665374738870/scratchpad/ot8/proof.txt; until [ -e /tmp/claude-1000/s/665374738870/scratchpad/ot8/close ]; do sleep 1; done; exit 0\"}","toast":"Opened in x-terminal-emulator on <host>"}
```

`cat proof.txt`:

```text
/tmp/claude-1000/s/665374738870/scratchpad/ot8/lc-fake-claude-ot8
/dev/pts/2743f5b1c-968f-4c00-9de5-572d7f75a79a
shell=4034939
```

`ps -o pid,ppid,tty,args` while the window was open (console, terminal, its agent, the shell):

```text
    PID    PPID TT       COMMAND
4032494 4032493 ?        node --import tsx server/main.ts
4034817 4032494 ?        x-terminal-emulator -- bash -lc sh -c 'pwd; tty; echo 743f5b1c-968f-4c00-9de5-572d7f75a79a; echo shell=$PPID' | tee /tmp/claude-1000/s/665374738870/scratchpad/ot8/proof.txt; until [ -e /tmp/claude-1000/s/665374738870/scratchpad/ot8/close ]; do sleep 1; done; exit 0; exec bash
4034882 4034817 ?        /usr/libexec/ptyxis-agent --socket-fd=3 --rlimit-nofile=524288
4034939 4034882 pts/2    /usr/bin/bash -lc sh -c 'pwd; tty; echo 743f5b1c-968f-4c00-9de5-572d7f75a79a; echo shell=$PPID' | tee /tmp/claude-1000/s/665374738870/scratchpad/ot8/proof.txt; until [ -e /tmp/claude-1000/s/665374738870/scratchpad/ot8/close ]; do sleep 1; done; exit 0; exec bash
```

The terminal process 4034817 held the master of the device: `grep tty-index /proc/4034817/fdinfo/*` gave `tty-index: 2`.
To close the window the flag file was written. `ps -o pid,args -p 4034817,4034882,4034939` then listed no process:

```text
    PID COMMAND
[exit 1]
```

### Results

- Each window started in the repo folder, on its own `/dev/pts` device, with the session id of the run.
- Ptyxis takes `-e` (`ps` shows the argv of the terminal with `--` in its place).
- Each of the three opens ran in its own `ptyxis` process, a child of the console. A `ptyxis --gapplication-service`
  that was already running on the desktop stayed as it was.
- Not seen on a real window: that the window stays open after the command (`exec bash`), because this command ends the
  shell before it. A run of such a line in a pseudo terminal with no window (`script`) ended at a shell prompt in the
  repo folder.
- No screenshot: `org.gnome.Shell.Screenshot.ScreenshotWindow` answered `AccessDenied: ScreenshotWindow is not allowed`,
  and no screenshot tool is installed.
- After the check: the second console was stopped (nothing listens on 7188), the database `loops_ot8_check_test` was
  dropped and the scratch folder was removed. Port 7070 was not touched.

### Stub check

| Stub | Result |
|---|---|
| a launcher that starts nothing (test mode, no hook) | 502 and no proof file |
| a window in another folder | `pwd` in the proof file would be that folder, not `lc-fake-claude-ot8` |
| a proof file that the test wrote itself | it would have no `/dev/pts` device and no shell that `ps` lists under a `ptyxis` process |

Ratchet: none (new behaviour; documentation).

## OT9 defects (569, 570, 571)

Three faults that the agent acceptance of OT9 found on main 9c3bb68, fixed on one branch from main add3db2. Linux, Node 26. The lane
database was `loops_ot9_defects_test` and the e2e port 7291. The name of the machine is replaced by `my-computer` in every output.

It adds a toast text and two wrap rules and changes the hash of the preview sources, so it waited for the owner. The results under
"Green" are those from before the approval, when three checks failed for the missing entry only.

### Red

The three e2e cases came first and ran before the first edit of the code (`npm run build`, then
`npx playwright test tests/e2e/terminal.spec.ts -g "<name>"`):

```text
569  -g "no launcher"   Expected substring: not "no longer"
                        "Custom is no longer on my-computer. Choose another terminal app in Settings."
                        1 failed
570  -g "copied toast"  "1440": textPastToast 1074, offLeft 0,  offRight 0     (expected 0, 0, 0)
                        "390":  textPastToast 1074, offLeft 25, offRight 25    (expected 0, 0, 0)
                        1 failed
571  -g "long host"     underSave of 38 characters: 40 at 390 px, 70 at 360, 110 at 320       (expected 0)
                        underSave of 63 characters: 240 at 390 px, 270 at 360, 310 at 320     (expected 0)
                        1 failed
```

The faults are those of the issues. Two numbers differ: the text runs 1074 px past the toast, not 1043, and the 38-character name
runs 40 px under Save at 390 px, not 32.

The unit and API cases ran before the code too: `npx vitest run server/services/terminal-service.test.ts
web/features/loop-detail/terminal-text.test.ts` gave `3 failed | 17 passed`, and `npx vitest run --project api
tests/api/terminal-api.test.ts` gave `1 failed | 11 passed` (no `reason: "noLauncher"` in the details).

### Green

```text
npx playwright test tests/e2e/terminal.spec.ts        14 passed
npx vitest run --project api tests/api/terminal-api.test.ts   12 passed
```

Each step of `npm run verify`, one by one, before the approval and before the rebase:

| Step | Result |
|---|---|
| `design:states` | **fails**: the preview sources have `sha256:6a644812ef4ee6e86476a5d24ec49dd0440758391dc9e24982b992112eb9755c`, not approved; `states with shots: 162/162` |
| `typecheck`, `lang-scan --check-baseline`, `arch`, `ratchets`, `rule-lint` | exit 0 |
| `test:unit` | **1 failed**, 1649 passed, 4 skipped: only `preview-guard.test.ts`, the same hash |
| `test:contract` | 282 passed |
| `test:api` | 523 passed, 2 skipped |
| `api-smoke`, `build` | exit 0 |
| Playwright, projects `chromium`, `webkit-phone`, `iphone-lan` | 130 passed, 2 skipped |
| Playwright, project `visual` | **36 failed**, 22 passed, 31 did not run: all 36 failures are the guard of the preview sources |
| `phone:check -- --max 0` | `phone overflow: 0/12` |
| `uc-coverage -- --min 43` | `44/44` |

To see that the visual tests fail for that reason only, a throwaway worktree of the same commit ran them with the guard changed to
a warning (`tests/visual/ds/kit.ts`, not committed, the worktree removed): `89 passed`, `"pairs": 332, "worstRatio": 0.00059`
(limit 0.001). This is a measurement, not an approval.

### The older states do not change

`npm run design:shots` on a worktree of main add3db2 and on the branch, on one machine, then a compare of the decoded pixels:
`identical 324/324`. The committed shots were not written again.

### Stub check

| Stub | Result |
|---|---|
| the text of main for Custom with no launcher | Red 569 |
| one new text for both cases | the e2e case fails at the app that is gone (`Expected: "Konsole is no longer on my-computer. ..."`), and `terminal-text.test.ts` gives `1 failed \| 10 passed` |
| the CSS of main for the toast | Red 570 |
| the CSS of main for the host name | Red 571 |

### Decisions and differences

- The toast has no new `max-width`. A first version had `max-width: min(var(--size-dialog), 100%)`; it moved some corner pixels in
  5 of the 324 pictures (`identical 319/324`), because the percentage makes the stack wider. `overflow-wrap: anywhere` alone keeps
  the toast inside its stack, which the case of 570 measures.
- The wrap of the host name is a modifier, `.data.is-wrap`, so that no other `.data` breaks.
- `TERMINAL_NOT_AVAILABLE` keeps its code; Custom with no launcher adds `details.reason: "noLauncher"` (docs/API.md).
- The e2e case of 569 runs on Linux only: Windows always has Command Prompt and macOS always has Terminal.
- A follow-up outside the epic: at 320 px the chosen value of the Terminal app list is cut off (castraferrum#576).

### After the approval

The owner answered "Approved as shown" on 2026-12-23; `design/APPROVED.md` has the entry. The branch was then rebased on main
bde1095, which has the per-pixel colour threshold 0.05 of the visual tests (castraferrum#580), with no conflict. The hash of the
preview sources stayed the same. The full `npm run verify` on the rebased head is reported in pull request 577.

Ratchet: none (new behaviour).

## OT9

The final verify and the agent acceptance, the second attempt, on 2026-12-23. Every run is on main 5928c5c (the branch only adds documents), Linux, Node 26. The first attempt, on main 9c3bb68, found the three defects of the section above; nothing of it is carried over. The host name of the machine is written as `<host>`, because this repository is public.

**Result: every goal row is green, every stub is red, and the acceptance found no open defect.**

### Part 1: the goal rows

| Goal | What the user sees | Command on main, and its literal result | The oracle ran on | Stub that the oracle failed | Ratchet |
|---|---|---|---|---|---|
| G1 | The button opens the command of the loop in the repo folder, on the computer of the console | `npx playwright test tests/e2e/terminal.spec.ts` -> `14 passed (14.3s)`, both `@UC-44` cases in it; `npx vitest run --project api tests/api/terminal-api.test.ts` -> `Tests  12 passed (12)`; three real windows on Linux in "OT8" | the real build and server with the fake launcher; OT8: real windows, not run again here | the button only shows a toast: `2 failed`; the server answers 200 and starts nothing: `2 failed`, and `6 failed \| 6 passed (12)` of the API | none |
| G2 | Settings has a Terminal group, and its values survive a restart | the same e2e file, "both survive a server restart" -> passed; `npx playwright test --project=visual` -> the four settings states at ratio 0 | the real server, stopped and started, and a real database | Save shows its toast and calls no API: `Expected: "konsole"`, `Received: "gnome-terminal"`, `1 failed` | none |
| G3 | A loop has its own command; empty uses the default | the same e2e file, the five editor cases and `@UC-44` -> passed | the real server with the fake launcher | the editor does not send the field: `3 failed`, `2 passed`; the server ignores the command of the loop: `2 failed` | none |
| G4 | A bad command or launcher is refused under its field | `npx vitest run --project api tests/api/settings-api.test.ts` -> `Tests  18 passed (18)`; the e2e case "a command without {sessionId}" -> passed | the real API and page | every text is accepted: `13 failed \| 5 passed (18)`, and the e2e case `1 failed` | none |
| G5 | A failure names the reason and the fix, and Copy command still works | `@UC-44` with `FAKE_TERMINAL_FAIL=notFound` and "Open in terminal with no launcher" -> passed; `npx vitest run --project unit server/adapters/terminal server/services/terminal-service.test.ts shared/domain/resume-command.test.ts web/features/loop-detail/terminal-text.test.ts` -> `Tests  96 passed (96)` | the fake launcher; the unit tests map `-1743` and `ENOENT` | a failure shows the success toast: `2 failed`; a missing launcher is named as an app that is gone: `1 failed` | none |
| G6 | The new parts match the approved preview, on the desktop and the phone, light and dark | `npx playwright test --project=visual` -> `89 passed (3.5m)`, `"pairs": 332, "worstRatio": 0.00086` (limit 0.001, per-pixel threshold 0.05); `npm run ratchets -- --base main` -> `ratchets: ok` | the real build next to the live approved preview | Save is not the primary button: `settings-terminal-light · page: 0.35 % off`; a class that the system does not define: `unknown classes: 1`; the toast without its wrap rule and the host name without its wrap rule: `1 failed` each | none |

Red is not applicable: this task builds nothing. The stubs ran in a throwaway second worktree, each after its own `npm run build`; the worktree is removed.

The ten states of the epic, light and dark, in `reports/compare/ds/report.json`: 0.00003 or less in every region.

`npm run verify`, one command, **exit 0**:

```text
states with shots: 162/162
baseline check: ok
dependency-cruiser: 0 violations
arch-fixtures: 25/25 violations caught
ratchets: ok
rule-lint: ok (rule lines 18, without a check 7, new 0)
      Tests  1654 passed | 4 skipped (1658)
      Tests  282 passed (282)
      Tests  523 passed | 2 skipped (525)
  2 skipped
  219 passed (9.2m)
phone overflow: 0/12
UCs with a green e2e: 44/44
EXIT 0
```

The run on the head of the pull request, with this section in it, is in the body of that pull request.

`epic.mjs check <n> --dry-run` answers PASS for 141 (pull request 558), 142 (550), 143 (560), 144 (553), 146 (561), 147 (564), 148 (565), 149 (567), 538 (545), 546 (548), 549 (552), 555 (557), and 569, 570 and 571 (577). It answers FAIL, "no merged pull request closes it", for three issues that have none by design: 145 (closed by the approval of the owner), 540 (closed with the output of verify) and 554 (a duplicate of 555).

### Part 2: the acceptance journey

The real build, a second console on its own port and its own `_test` database, the fake launcher and the fake Claude, at 1440 x 900 and 390 x 844, light and dark. The journey sets the default command in Settings, gives one loop its own command in the editor, opens an ended run of both loops, and makes the terminal fail. Then it takes away the saved app, the repo folder and every known terminal app, and does the fix that the last toast names. What the fake terminal got, once for each loop and size:

```text
{"app":"custom","argv":["mytty","--cwd","<repo>","-e","claude --resume <session id> --dangerously-skip-permissions"],"cwd":"<repo>"}
{"app":"custom","argv":["mytty","--cwd","<repo>","-e","claude --resume <session id> --verbose"],"cwd":"<repo>"}
```

A failure added no entry. With no known app the toast is "No terminal app is set up on <host>. Fill in the Launcher in Settings."; after the Launcher was saved, the same button opened a window. Signed out, the three routes answer 401.

The three fixed cases, in pixels:

```text
the Copied toast of a command with 180 characters in one word
1440: text past the toast 0, left 976, right 1416
 390: text past the toast 0, left  16, right  374
the host name in Settings       ends   Save starts
38 characters at 1440            848           971
38 characters at  390            261           297
38 characters at  320            212           227
63 characters at 1440            900           971
63 characters at  390            283           297
63 characters at  320            212           227
```

Each of the 132 images was opened and judged, next to its state of the preview or its rule. `{light,dark}` names two images.

| Image | State or rule | Verdict |
|---|---|---|
| `desktop-01-settings-terminal-{light,dark}` | `settings-terminal` | as drawn |
| `desktop-02-settings-terminal-custom-{light,dark}` | `settings-terminal-custom` | as drawn |
| `desktop-03-settings-terminal-err-{light,dark}` | `settings-terminal-err` | as drawn |
| `desktop-04-settings-terminal-saved-{light,dark}` | `settings-terminal` | as drawn |
| `desktop-05-editor-resume-command-{light,dark}` | `editor-resume-command` | as drawn |
| `desktop-06-editor-resume-command-err-{light,dark}` | `editor-resume-command` | as drawn |
| `desktop-07-editor-resume-command-typed-{light,dark}` | `editor-resume-command` | as drawn |
| `desktop-08-loop-own-command-{light,dark}` | SYSTEM.md, "Terminal" | as drawn |
| `desktop-09-loop-settings-resume-command-{light,dark}` | `loop-settings-resume-command` | as drawn |
| `desktop-10-loop-settings-default-{light,dark}` | SYSTEM.md, "Terminal" | as drawn |
| `desktop-11-run-open-terminal-default-{light,dark}` | `run-open-terminal` | as drawn |
| `desktop-12-run-open-terminal-opened-default-{light,dark}` | `run-open-terminal-opened` | as drawn |
| `desktop-13-run-open-terminal-own-{light,dark}` | `run-open-terminal` | as drawn |
| `desktop-14-run-open-terminal-opened-own-{light,dark}` | `run-open-terminal-opened` | as drawn |
| `desktop-15-run-resume-copied-{light,dark}` | `run-resume-copied` | as drawn |
| `desktop-16-run-running-{light,dark}` | SYSTEM.md, "Terminal": no button while running | as drawn |
| `desktop-17-run-long-command-1440-{light,dark}` | `run-open-terminal` | as drawn |
| `desktop-18-run-long-command-1024-{light,dark}` | `run-open-terminal` | as drawn |
| `desktop-19-run-long-command-768-{light,dark}` | `run-open-terminal` | as drawn |
| `desktop-20-run-resume-copied-long-{light,dark}` | SYSTEM.md, "Toast" | the text stays in the toast, the toast on the screen; castraferrum#570 is fixed |
| `desktop-21-run-open-terminal-failed-{light,dark}` | `run-open-terminal-failed` | as drawn |
| `desktop-22-settings-terminal-app-gone-{light,dark}` | `settings-terminal` | as drawn |
| `desktop-23-run-open-terminal-not-available-{light,dark}` | `design/ds/index.html`, the failure toasts | as drawn |
| `desktop-24-vi-settings-terminal-{light,dark}` | `settings-terminal` | as drawn |
| `desktop-25-vi-editor-resume-command-{light,dark}` | `editor-resume-command` | as drawn |
| `desktop-26-vi-run-open-terminal-opened-{light,dark}` | `run-open-terminal-opened` | as drawn |
| `desktop-27-settings-terminal-host-38-1440-{light,dark}` | `settings-terminal` | the name wraps and ends before Save; castraferrum#571 is fixed |
| `desktop-28-settings-terminal-host-63-1440-{light,dark}` | `settings-terminal` | the name wraps and ends before Save; castraferrum#571 is fixed |
| `desktop-29-run-open-terminal-repo-missing-{light,dark}` | `design/ds/index.html`, the failure toasts | as drawn |
| `desktop-30-settings-terminal-no-app-{light,dark}` | `settings-terminal-custom` | as drawn, with an empty Launcher |
| `desktop-31-run-open-terminal-no-launcher-{light,dark}` | `design/ds/index.html`, the failure toasts | as approved; castraferrum#569 is fixed |
| `desktop-32-vi-run-open-terminal-no-launcher-{light,dark}` | `design/ds/index.html`, the failure toasts | as approved; castraferrum#569 is fixed |
| `phone-01-settings-terminal-{light,dark}` | `phone-settings-terminal` | as drawn |
| `phone-02-settings-terminal-custom-{light,dark}` | `phone-settings-terminal` | as drawn |
| `phone-03-settings-terminal-err-{light,dark}` | `phone-settings-terminal` | as drawn |
| `phone-04-settings-terminal-saved-{light,dark}` | `phone-settings-terminal` | as drawn |
| `phone-05-editor-resume-command-{light,dark}` | `phone-form-new` | as drawn; the Executor choice of the test mode overlaps (castraferrum#572, outside the epic) |
| `phone-06-editor-resume-command-err-{light,dark}` | `phone-form-new` | as drawn; the Executor choice of the test mode overlaps (castraferrum#572, outside the epic) |
| `phone-07-editor-resume-command-typed-{light,dark}` | `phone-form-new` | as drawn; the Executor choice of the test mode overlaps (castraferrum#572, outside the epic) |
| `phone-08-loop-own-command-{light,dark}` | SYSTEM.md, "Terminal" | as drawn |
| `phone-09-loop-settings-resume-command-{light,dark}` | `loop-settings-resume-command` | as drawn |
| `phone-10-loop-settings-default-{light,dark}` | SYSTEM.md, "Terminal" | as drawn |
| `phone-11-run-open-terminal-default-{light,dark}` | `phone-run-open-terminal` | as drawn |
| `phone-12-run-open-terminal-opened-default-{light,dark}` | `run-open-terminal-opened`, phone width | as drawn |
| `phone-13-run-open-terminal-own-{light,dark}` | `phone-run-open-terminal` | as drawn |
| `phone-14-run-open-terminal-opened-own-{light,dark}` | `run-open-terminal-opened`, phone width | as drawn |
| `phone-15-run-resume-copied-{light,dark}` | `run-resume-copied` | as drawn |
| `phone-16-phone-run-more-menu-{light,dark}` | no state; as before the epic | as drawn |
| `phone-17-run-running-{light,dark}` | SYSTEM.md, "Terminal": no button while running | as drawn |
| `phone-18-run-long-command-390-{light,dark}` | `phone-run-open-terminal` | as drawn |
| `phone-19-run-long-command-320-{light,dark}` | `phone-run-open-terminal` | as drawn |
| `phone-20-run-resume-copied-long-{light,dark}` | SYSTEM.md, "Toast" | the text stays in the toast, the toast on the screen; castraferrum#570 is fixed |
| `phone-21-run-open-terminal-failed-{light,dark}` | `run-open-terminal-failed` | as drawn |
| `phone-22-settings-terminal-app-gone-{light,dark}` | `phone-settings-terminal` | as drawn |
| `phone-23-run-open-terminal-not-available-{light,dark}` | `design/ds/index.html`, the failure toasts | as drawn |
| `phone-24-vi-settings-terminal-{light,dark}` | `phone-vi-settings` | as drawn |
| `phone-25-vi-editor-resume-command-{light,dark}` | `phone-form-new` | as drawn; two older rows are cut or wrap (castraferrum#572, outside the epic) |
| `phone-26-vi-run-open-terminal-opened-{light,dark}` | `run-open-terminal-opened`, phone width | as drawn |
| `phone-27-settings-terminal-host-38-390-{light,dark}` | `phone-settings-terminal` | the name wraps and ends before Save; castraferrum#571 is fixed |
| `phone-28-settings-terminal-host-38-320-{light,dark}` | `phone-settings-terminal` | the name wraps and ends before Save; castraferrum#571 is fixed. "Automatic" of the older Theme control is wider than its segment at 320 px (castraferrum#576, outside the epic) |
| `phone-29-settings-terminal-host-63-390-{light,dark}` | `phone-settings-terminal` | the name wraps and ends before Save; castraferrum#571 is fixed |
| `phone-30-settings-terminal-host-63-320-{light,dark}` | `phone-settings-terminal` | the name wraps and ends before Save; castraferrum#571 is fixed. "Automatic" of the older Theme control is wider than its segment at 320 px (castraferrum#576, outside the epic) |
| `phone-31-run-open-terminal-repo-missing-{light,dark}` | `design/ds/index.html`, the failure toasts | as drawn |
| `phone-32-settings-terminal-no-app-{light,dark}` | `phone-settings-terminal` | as drawn, with an empty Launcher |
| `phone-33-run-open-terminal-no-launcher-{light,dark}` | `design/ds/index.html`, the failure toasts | as approved; castraferrum#569 is fixed |
| `phone-34-vi-run-open-terminal-no-launcher-{light,dark}` | `design/ds/index.html`, the failure toasts | as approved; castraferrum#569 is fixed |

### Earlier decisions, judged here

- **The 44 px check of the phone (OT5).** The label (18 px), a gap of 4 px and the input (32 px) make a target of 54 px. A tap on the label or the input gives the focus; a tap in the gap does nothing. The approved preview draws exactly this, and `tests/e2e/phone.spec.ts` measures every control the same way. No defect.
- **No placeholder, or the factory command, until the settings are read (OT6, OT7).** No goal row speaks of it; the gap is castraferrum#559, outside the epic.
- **The texts of `RUN_NOT_ENDED` and `RUN_HAS_NO_SESSION` (OT7).** Reached only in a race; they follow the rule of every refused action. No defect.
- **The button when the repo folder is gone (OT7).** The press names the reason and the fix with the approved text. No defect.

### Before and after

Ratchet: none (new behaviour). Against OT0 (main fb1ca56):

| Count | OT0 | main 5928c5c |
|---|---|---|
| unit | 1537 passed, 4 skipped | 1654 passed, 4 skipped |
| contract | 278 passed | 282 passed |
| api | 486 passed, 2 skipped | 523 passed, 2 skipped |
| Playwright, every project | 204 passed, 2 skipped | 219 passed, 2 skipped |
| uc-coverage | 43/43 | 44/44 |
| states | 162/162 | 162/162 |

### What no agent could prove

- No real window on Windows or macOS was opened (castraferrum#563).
- No real `claude --resume` conversation was opened: OT8 ran a harmless command in its real windows on Linux.
- No person looked at the screens of the finished app.
