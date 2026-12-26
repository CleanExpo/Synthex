# Synthex full journey audit: summary, 22/12/2026

**0 of 13 journeys are LIVE AND PROVEN. Synthex is not signed off.** The baseline was also 0.

Sign-off gate result: `signoff_gate.py: exit 1` (not proven). The gate is in the `full-journey-audit` skill
(CleanExpo/skills-library, PR #474), not in this repository. `check_evidence.py` here only proves that the matrix matches the
test reports.

## What was tested

- The live site at commit `173919a9`, on desktop, tablet and phone, by Claude and separately by Cursor (grok-4.7-high).
- Only what someone can do without signing in. Nothing was sent, generated or published.
- Sixteen checks. Both testers got the same result on every one: ten pass, six fail.

**Working:** contact, waitlist and caption demo refuse bad details. The support form now sends its message, which it did not do
before #1167. Six work areas send a signed-out operator to sign in and remember the page. Sign-in and password reset refuse bad
details. Links that were never issued are refused. The database and the queue store answer.

**Failing:**

- The email provider refuses our key. (SYN-1225)
- The health check says unhealthy because it still asks for an AI key the business has decided not to use. A fix is built and
  waits for review. (SYN-1191)
- No AI provider is set. That is a decision, not a fault, but the scheduled AI jobs still try and fail. (SYN-1467)
- None of the five enquiry pages read mentions New Zealand. (UNI-4242)
- "Go Back" on the page-not-found screen does nothing. (UNI-4241)
- The invitation and credential link pages ask search engines to list them. (UNI-4243)

## Sign-in and publishing

These come from reading the code, not from a test on the live site:

- **Password reset:** the page says an email was sent, but production has no email provider chosen, so none is. An operator who
  forgets their password cannot get back in this way. (UNI-4240)
- **Publishing:** content approved in the calendar is never put in the publish queue, and nothing runs that queue on a schedule.
  Direct and scheduled posts use another path, which does run every five minutes. (SYN-1206)

## Defects

12 open: 3 P1, 6 P2, 3 P3. The full list is in `coverage-matrix.md`.

## What needs Phill

1. Name the accounts the audit may use on the live site: an operator, and a business that is safe to test in. Without them no
   journey can be proven from start to finish.
2. Email: finish the Mailtrap move (UNI-2959, SYN-1225). It is the outside step behind the refused key and the missing reset
   email.

## Biggest remaining risk

This audit has not shown that an operator can sign in, draft a post, approve it and see it published on the live site. The code
says the approved-calendar path cannot do it today.
