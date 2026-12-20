# Full journey audit

Before a release is signed off, this app is audited with the `full-journey-audit` skill. Only its
`matrix.py` may say **LIVE AND PROVEN**: two testers from different vendors (Claude Code and Cursor,
Codex as backup) must each pass a journey on desktop, tablet and mobile, against production, on the
commit the live health URL reports, with screenshots.

## Step 0 (ten-x-ratchet)

1. **Metric:** journeys PROVEN out of journeys in scope, and inventory items no journey covers.
2. **Baseline (21/12/2026, main):** 0 of 200 journeys PROVEN; 0 uncovered. Inventory: 211 pages,
   777 API routes, 69 files with forms.
3. **Target:** every in-scope journey PROVEN, 0 uncovered.
4. **Gate 1 controls:** the skill's self-tests, plus one planted failing journey that must come out FAIL.
5. **Budget:** one Claude lane and one Cursor lane per run, on the Mac Mini overnight.

## Files

- `inventory.json`: every page, API route, form, role and integration the code shows (from `discover.py`).
  Placeholder and orphan-page entries are leads to check, not findings.
- `journeys.json`: 200 draft journeys, one per app area, so nothing is uncovered. A draft has no steps
  and is UNTESTED until real steps are written. Start with the areas that earn money.
- `MATRIX.md`: the latest verdict.

How to run a lane: `~/.claude/skills/full-journey-audit/references/rollout.md`, "At run time".
Real charges and messages to real people need the founder's approval; test accounts only.
