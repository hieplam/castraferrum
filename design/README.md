# Castraferrum - design

The source of truth for the UI: the design system in [`ds/`](ds/) (look C "Soft studio", mobile-first), its preview and
the approved reference it was built from. Every UI change starts here (CLAUDE.md, "Design system first"). Start with
[`ds/SYSTEM.md`](ds/SYSTEM.md), the written rules, then look at the approved reference [`reference/`](reference/README.md).

| File | What it is | Used by |
|---|---|---|
| [`ds/SYSTEM.md`](ds/SYSTEM.md) | The written rules: principles, every token, type, contrast, interaction states, every component family, layout, content, accessibility, iOS, test ids, how to change the system and the checklist for UI pull requests | everyone who changes the UI; read it first |
| [`reference/`](reference/README.md) | Exports of the brainstorm canvas the owner approved on 2026-10-21 (phone and desktop boards, the tokens sheet) | the ratified input; the system and its preview are built to match it |
| [`ds/tokens.css`](ds/tokens.css) | Every token: colours (light and dark), type, space, sizes, radius, motion, layers, safe areas | the app (`web/ui/kit/styles.css` imports it as it is), the preview |
| [`ds/required-tokens.json`](ds/required-tokens.json), [`ds/contrast-pairs.json`](ds/contrast-pairs.json) | The token list and the contrast pairs `npm run design:tokens` checks | `verify`, CI |
| [`ds/components.css`](ds/components.css) | Every component class, reading only tokens | the app (`web/ui/kit/` is the React shell around these classes), the preview |
| [`ds/fonts.css`](ds/fonts.css) | Be Vietnam Pro and JetBrains Mono, self-hosted from `node_modules` (the app loads the same files through `web/ui/kit/fonts.ts`) | the design-system page, the preview |
| [`ds/index.html`](ds/index.html) | The design-system page: every component in both themes side by side, and two phone frames (`?frame=1&theme=light\|dark`). `npm run design:fit`, part of `verify`, checks that every demo fits its frame | reference |
| [`ds/STATES.md`](ds/STATES.md) | The state list of the preview (one row = one state) | `npm run design:states` |
| [`ds/preview/index.html`](ds/preview/index.html) | Index of every state with its approved light and dark shots | side-by-side review |
| [`ds/preview/app.html`](ds/preview/app.html) | Draws one state: `app.html?state=<id>&theme=light\|dark[&lang=vi]` | live view, shooting |
| `ds/preview/shots/` | `<id>-light.png` and `<id>-dark.png`: the record of what the owner approved | pull request bodies, side-by-side review; no test compares pixels with them |
| [`APPROVED.md`](APPROVED.md) | The project owner's approvals, and the decisions agents made under the owner's rules | every UI pull request |

## The preview

| File | Role |
|---|---|
| `ds/preview/states.js` | State catalogue (id, screen, description, viewport); the index page and the shooting script both read it |
| `ds/preview/preview.js` | Draw functions per screen and state, using only the classes of `ds/components.css`; all UI text goes through `t()` |
| `ds/preview/data.js` | Consistent sample data; the visual tests seed the same world into the test database (`tests/support/preview-world.ts`) |
| `ds/preview/messages.js` | Generated from `shared/i18n/*.ts`, only the texts that the preview shows; do not edit by hand (gitignored) |
| `ds/preview/schedule.js` | Generated from `shared/domain/schedule.ts`: schedule sentences, warnings, cron errors and the next runs; the preview never writes a schedule sentence itself (gitignored) |

UI text lives in `shared/i18n/en.ts` and `vi.ts`. Commands (run in the repository root): `npm run design:shots` generates
`messages.js` and `schedule.js` and re-shoots everything (`-- --only a,b` shoots a few states, `-- --dry` draws every state
and checks it without writing images); `npm run design:states` prints `states with shots: N/N` and exits 1 on a missing light
or dark shot, a state the preview cannot draw, a generated file that drifted from its source, or a source of the preview without
an approval (next section). To add a state: a row in
`ds/STATES.md`, an entry in `states.js`, a draw function in `preview.js`, then shoot.

## The reference of the visual tests

The visual tests (`npx playwright test --project=visual`, `tests/visual/ds/`) compare the real app with the approved preview itself, not with
the PNG files. For each state, the test opens `ds/preview/app.html?state=<id>&theme=<theme>` in the browser that shoots the app, shoots both
and compares them region by region. The limit is 0.1 % of the pixels of a region. Both pictures come from one text rasteriser, so the tests give
the same answer on Windows and on Linux (issue 546).

One pixel counts as equal up to a colour distance of `PIXEL_THRESHOLD` (`tests/visual/pixel-diff.ts`, pixelmatch's YIQ `threshold`,
0 to 1). The value is 0.05 and may only go down. It was 0.1, and then an accent of `#0f5a96` in the app next to the preview's `#0f766e`
passed (issue 551). Measured on Linux with all visual tests (332 picture pairs), three runs of the unchanged tree, which gave the same
numbers, and one run with that accent in the app only:

| Threshold | Unchanged tree: worst region | Regions over 0.1 % | Near colour in the app: worst region | Regions over 0.1 % |
|---|---|---|---|---|
| 0.1 | 0.059 % | 0 | 0.059 % | 0 (not seen) |
| 0.07 | 0.076 % | 0 | 5.363 % | 104 |
| **0.05** | **0.086 %** | **0** | **5.366 %** | **105** |
| 0.04 | 0.091 % | 0 | 5.366 % | 115 |
| 0.03 | 0.100 % (1 pixel under) | 0 | 5.367 % | 124 |
| 0.02 | 0.115 % | 2 | 5.367 % | 125 |
| 0 | 0.143 % | 2 | 5.371 % | 125 |

The 0.143 % at threshold 0 was the titles of `phone-gate-queue`, which the app drew in four text nodes each (castraferrum#579). With one node
per title, the worst region of the unchanged tree at threshold 0 is 0.062 % and no region is over the limit. The table and the value of the
threshold are from before that fix.

0.05 is the lowest of these that keeps at least a tenth of the limit free on the unchanged tree. Windows is not measured. To measure again,
run the visual project, then `node --import tsx scripts/visual-threshold.mts [threshold ...]`.

A state is shot with the pointer parked away from the page's controls: a hover or pressed colour is near the colour at rest, and the
preview draws the state at rest.

The sources of the preview are the reference, so a change of one of them needs an approval. [`APPROVED.md`](APPROVED.md) holds the hash of the
approved sources in the last line that starts with `- **Preview sources:**`. It covers `ds/tokens.css`, `ds/components.css`, `ds/fonts.css`, the
four files of `ds/preview/` that draw a state (`app.html`, `data.js`, `states.js`, `preview.js`), the texts and the schedule sentences that the
preview shows, and the versions of the font packages. When the sources have another hash, `npm run design:states` and each visual test fail and
print the new hash. To change a source:

1. Make the change, and look at the changed states in `ds/preview/app.html`.
2. Shoot the changed states again: `npm run design:shots -- --only <id>,<id> --compress`. Do not shoot the others.
3. Add an entry at the end of `APPROVED.md`: what changed, what did not change, and who approved it (the owner, or the standing rule that lets
   an agent do it). Its last line is the new hash, as `npm run design:states` prints it. Never edit the hash of an older entry.

The comparison of the real app with the preview (approved preview, real app, diff, mismatch ratio per region) is generated,
never committed: `npm run verify` writes it to `reports/compare/ds/`, and `npm run design:compare` writes it to
`design/compare/ds/` (gitignored).

## Changing the system

A component never writes a colour, size, spacing or radius value directly, and the app uses no class the system does not
define (`npm run design:lint`, `npm run ratchets`). A gap in the system becomes an issue labelled `design-system`; see "How to
change the system" in [`ds/SYSTEM.md`](ds/SYSTEM.md). The addition is drawn on the design-system page and in the preview,
re-shot, and recorded in [`APPROVED.md`](APPROVED.md).

The first design system of the console ("Control room", 2026-10-18) and its preview were deleted at the cut-over of the UI
uplift (epic #63, task U25); they stay in the git history.
