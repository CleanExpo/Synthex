# Full journey audit: Synthex, local run (21/12/2026)

Skill: `full-journey-audit` (`~/.claude/skills/full-journey-audit`). Linear: UNI-4194 (parent UNI-4148).
Only `matrix.py` may say LIVE AND PROVEN; a local run never can. Each result below is [VERIFIED] from the tool
output of this run, except where it says otherwise.

## Step 0

| Item         | Value                                                                                                                                                                              |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Metric**   | Matrix cells proven by both auditors, out of the cells required (`matrix.py`, `matrix.json`).                                                                                      |
| **Baseline** | 0 of 105 proven (21/12/2026, before this run).                                                                                                                                     |
| **Target**   | 105 of 105 proven on the deployed commit in production. This local run aims for every runnable cell passed by both auditors, and every other cell blocked by a named outside step. |
| **Gate 1**   | The skill's self-tests, plus a control: the journeys must fail on the old pages. They did: 27 of 57 checks passed on main at `962c5f8e7`.                                          |
| **Budget**   | One Claude lane and one Cursor lane (`grok-4.7-high`, included usage), local only, inside the 175-minute queue job. No real emails, posts, AI calls or production data.            |

Marketing metric moved: none directly. This makes the enquiry pages trustworthy; it publishes nothing.

## Builds on

`docs/journeys/` maps 200 draft journey areas. This run walks the ones a person starts from a public page, and the
operator's way in (`JOURNEYS.md`).

## Result

Both lanes walked commit `3ec60e75a`. Claude used Playwright (`tests/e2e/journeys/`). Cursor used `cursor-agent` with
its own scripts: blind first, then a challenge, then a last re-run (`disagreements.md`).

`python3 ~/.claude/skills/full-journey-audit/scripts/matrix.py audit/2026-12-21/matrix.json`:

```
cells 105 | proven 54 | blocked 51 | problems 1
NOT LIVE: environment is 'local', not production
NOT PROVEN
(exit 1)
```

The BLOCKED lines are left out here; they are in `matrix.json`.

- Passed by both lanes, locally: 54 of 105 cells.
- Failing today: 3 of the blocked cells. In an outage, sign-in shows the wrong message on all three devices
  (UNI-4197). Both lanes saw it. The fix is in a separate change, because sign-in code needs its own full review.
- There was no database. Journeys that need one were walked only as an outage.

## Defects found in this run

| Ticket   | Sev | What a person sees                                                                                                                                                                                                                                                                                                          | Status                |
| -------- | --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| UNI-4195 | P1  | The support page's form sent nothing, and gave no sign of that.                                                                                                                                                                                                                                                             | fixed                 |
| UNI-4196 | P2  | Public forms thanked people for any success status, showed program text, or blamed the person's connection. A testimonial link was called expired in an outage.                                                                                                                                                             | fixed                 |
| UNI-4202 | P2  | The caption demo's answer was off screen on a phone. Four support cards looked clickable and did nothing. Found by Cursor.                                                                                                                                                                                                  | fixed                 |
| UNI-4203 | P2  | A contact or support message made only of spaces was accepted and confirmed. Found by Cursor.                                                                                                                                                                                                                               | fixed                 |
| UNI-4204 | P1  | Text typed while a form was sending was lost. Contact and the strategy brief were confirmed without proof from the mail provider or the lead store. A second request for the same map was ignored in silence. A brief could mix one approved direction with another's goal. Found by the release review (Cursor and Codex). | fixed                 |
| UNI-4197 | P2  | Sign-in outage message, above.                                                                                                                                                                                                                                                                                              | open, separate change |
| UNI-4199 | P2  | Three pages still show the old logo.                                                                                                                                                                                                                                                                                        | open                  |
| UNI-4201 | P2  | Follow-ups: a retry can send twice, the invite page reads its own reply, unused form components, password reset wording.                                                                                                                                                                                                    | open                  |

Kind table (repeated-finding rule):

| Kind                                                                       | Instances                                 | Design change                                                                                                                                                                                                 |
| -------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A success status read as a receipt                                         | seven public forms                        | One reader, `lib/forms/form-reply.ts`: only the receipt a route really sends counts, never one with an error beside it. `public-forms-use-one-reader.test.ts` fails if a public form reads a reply by itself. |
| The answer is on the page but off screen                                   | contact, support, caption demo            | One shared ref, `lib/forms/reveal.ts`, required by the same guard. The journeys require the answer to be fully in view and never scroll to it.                                                                |
| A form does something while a request is open, or before the page is ready | seven public forms                        | One form element, `components/forms/PublicForm.tsx`: its fields are locked until the page can send and while a request is open, and it is always a POST. The guard forbids any other form element.            |
| Spaces count as an answer                                                  | contact, caption demo, testimonial routes | The route owns the rule: remove spaces, then check. The same guard covers all five public routes that take free text.                                                                                         |

## Blockers (local)

1. **Signed-in journeys, stored results and J10 (48 cells):** they need a migrated throwaway test database and a test
   operator. This headless session's permission layer refused that step.
2. **Sign-in outage message (3 cells):** the separate change for UNI-4197 waits for Phill.
3. **Production re-run** of every cell, after Phill merges and the deployment finishes.

Not covered at all: see "Not in this run" in `INVENTORY.md`. The white box on the `/demo` pictures is a YouTube
video: the browser was not allowed to leave this Mac.
