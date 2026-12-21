# Full journey audit, Synthex, production pass, 22/12/2026

Start with `summary.md`. Ticket: UNI-4148. Synthex is Unite-Group's internal marketing agency, so the people here are the
operator who runs it and the outsiders who meet its public pages.

## Step 0: the bar

1. **Metric:** journeys LIVE AND PROVEN ÷ journeys found. Second measure: checks passed by both lanes on production.
2. **Baseline:** 0 of 13 journeys. No check had been run on production by two lanes before.
3. **Target:** 13 of 13.
4. **Checks:** the two Playwright runs below, `check_evidence.py`, and the skill's `signoff_gate.py`.
5. **Budget:** one run, 180 minutes, subscription accounts only.

## What this pass covers

Only what a signed-out person can do on https://synthex.social, on desktop, tablet and phone. It was read-only:
`__tests__/read-only.ts` stops every request that is not GET or HEAD inside the browser. There is no
`docs/audit/test-accounts.md`, so nothing was signed in, created, sent, generated or published.

Other work this pass does not repeat:

- The local run of 21/12/2026 (#1167, `audit/2026-12-21/`): both lanes, forms and outages, on a local build.
- The inventory and 200 draft journey areas (#1162, `docs/journeys/`).

## The release changed during the run

The first lane A run was on `962c5f8e`. #1167 was merged at 03:47 AEST and went live a few minutes later, so both lanes
were started again on `173919a9`. Every result in the matrix is for `173919a9`. The first run is kept in
`evidence/previous-release/`. Two rows changed with the release:

- **J2a, support form:** it sent nothing before, and now it sends. The old and new forms have different fields, so the test
  was rewritten for the new one.
- **J9b, private-link pages:** the testimonial page is now hidden from search engines. The other two pages are not.

## The two lanes

| Lane | Tool and model               | Spec                           | Report                         |
| ---- | ---------------------------- | ------------------------------ | ------------------------------ |
| A    | Claude Code, claude-opus-5-5 | `__tests__/production.spec.ts` | `evidence/lane-a/results.json` |
| B    | Cursor CLI, grok-4.7-high    | `__tests__/laneb.spec.ts`      | `evidence/lane-b/results.json` |

Lane B got the 16 rows with the expected results, the site address and the read-only fixture. It did not get lane A's spec
or results. Local folder paths were removed from the reports, and the repository's
formatter tidied the layout of every file here. No result was changed.

Cursor's last debugging run covered only J11a and wrote over its full report. Claude Code then ran Cursor's spec again,
unchanged, to get the full report back. It gave the result Cursor had written in `lane-b-verdict.json` on all 16 rows and all
three devices.

## Seen to fail

Lane A's checks were broken on purpose in the browser, on the phone size, and each went red (`evidence/planted/`):

| Fault (`PLANT=`)                            | Went red                          |
| ------------------------------------------- | --------------------------------- |
| `write`: the page sends a request by itself | J1a, J2a, J3a, J6a, J7b, J8a      |
| `field`: the boxes are locked               | J1a, J2a, J3a, J6a, J7a, J7b, J8a |
| `return`: sign-in forgets the way back      | J7a                               |
| `intake`: a refused link still shows a form | J9a                               |

J13d and J13e use the same check as J13a to J13c, which are red on the live site. J9b, J11a and J12a also fail there today.

## Run it again

```bash
cd docs/audit/full-journey/2026-12-22/__tests__
PROD_SHA=<full commit that /api/health buildId starts with> LANE=lane-a-rerun npx playwright test -c playwright.config.ts production.spec.ts
python3 ../check_evidence.py
```

`LANE` names the evidence folder. Use a new name each time: `lane-a` and `lane-b` hold the results the matrix quotes.
`check_evidence.py` checks those committed results. These specs open production, so no CI job runs them.

Screen sizes are 1440 wide for desktop, Playwright's iPad Pro 11 (834) and iPhone 15 (393). All three run in Chromium, so
Safari itself was not tested.
