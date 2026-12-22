# Coverage matrix, Synthex production, 22/12/2026

Commit `173919a9e49f01da02acde8af9cfce60cc12320b`. Devices: desktop, tablet, phone. The same data in machine form: `coverage-matrix.json`.

## What was run

| Row  | Role                  | Expected                                                                             | Lane A (Claude) | Lane B (Cursor, grok-4.7-high) | Defect |
| ---- | --------------------- | ------------------------------------------------------------------------------------ | --------------- | ------------------------------ | ------ |
| J1a  | visitor               | Contact refuses a blank name and a bad email, keeps the message and sends nothing    | PASS            | PASS                           | -      |
| J2a  | visitor               | The support form sends a completed message to the server                             | PASS            | PASS                           | -      |
| J3a  | visitor               | The waitlist refuses a bad email and sends nothing                                   | PASS            | PASS                           | -      |
| J6a  | visitor               | The caption demo refuses a blank business name and sends nothing                     | PASS            | PASS                           | -      |
| J7a  | operator              | Six work areas send a signed-out operator to sign in and remember the page           | PASS            | PASS                           | -      |
| J7b  | operator              | Sign-in refuses a bad email and an empty password, and sends nothing                 | PASS            | PASS                           | -      |
| J8a  | operator              | Password reset refuses a bad email, and a reset link that was never issued           | PASS            | PASS                           | -      |
| J9a  | invited person        | Testimonial and credential links that were never issued are refused and show no form | PASS            | PASS                           | -      |
| J9b  | invited person        | Pages opened from a private link tell search engines not to list them                | FAIL            | FAIL                           | D-10   |
| J11a | visitor               | Go Back on the page-not-found screen returns to the page before                      | FAIL            | FAIL                           | D-09   |
| J12a | visitor (New Zealand) | At least one enquiry page names New Zealand                                          | FAIL            | FAIL                           | D-06   |
| J13a | operator              | The live health check says healthy                                                   | FAIL            | FAIL                           | D-05   |
| J13b | operator              | An AI provider is set up for drafting                                                | FAIL            | FAIL                           | D-04   |
| J13c | operator              | The email provider accepts our key                                                   | FAIL            | FAIL                           | D-03   |
| J13d | operator              | The database answers                                                                 | PASS            | PASS                           | -      |
| J13e | operator              | The queue store answers                                                              | PASS            | PASS                           | -      |

## Journeys

A journey is LIVE AND PROVEN only when all of it is. The rows above cover the signed-out part.

| Journey                                              | Status                        | Not tested on production                    |
| ---------------------------------------------------- | ----------------------------- | ------------------------------------------- |
| J1 Contact enquiry reaches the team                  | PARTIAL: signed-out part only | a message really delivered and answered     |
| J2 Support request reaches the team                  | PARTIAL: signed-out part only | a message really delivered and answered     |
| J3 Waitlist sign-up is stored                        | PARTIAL: signed-out part only | a real sign-up and its stored row           |
| J4 Opportunity map scan leads to an enquiry          | UNVERIFIED                    | everything                                  |
| J5 Idea explorer leads to a brief                    | UNVERIFIED                    | everything                                  |
| J6 Caption demo writes a caption                     | PARTIAL: signed-out part only | a real caption                              |
| J7 Operator signs in and works in the right business | PARTIAL: signed-out part only | signing in, switching business, signing out |
| J8 Operator resets a forgotten password              | PARTIAL: signed-out part only | the reset email and the new password        |
| J9 Invited person uses a private link                | FAIL: D-10                    | links that were really issued               |
| J10 Operator drafts, approves and publishes content  | UNVERIFIED                    | everything                                  |
| J11 A wrong address leads back to the site           | FAIL: D-09                    | the home and dashboard links                |
| J12 A New Zealand business can enquire               | FAIL: D-06                    | a real enquiry from New Zealand             |
| J13 The operator can trust the health checks         | FAIL: D-05, D-04, D-03        | the alert that a failed check should send   |

## Open defects

| ID   | Severity | Ticket   | Defect                                                                                                                                            | Found by                         |
| ---- | -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| D-01 | P1       | UNI-4240 | Password reset says an email was sent, but production never sends it                                                                              | code and setting names           |
| D-02 | P1       | SYN-1206 | Approved calendar content never reaches the publish queue, and nothing runs that queue                                                            | code                             |
| D-03 | P1       | SYN-1225 | The email provider refuses our key (401). The move to Mailtrap is not done                                                                        | both lanes, production           |
| D-04 | P2       | SYN-1467 | No AI provider is set, by the founder ruling to use accounts and not keys. Scheduled AI jobs still try and fail; the off switch is not finished   | both lanes, production, and logs |
| D-05 | P2       | SYN-1191 | The health check says unhealthy because it still requires OPENROUTER_API_KEY, so it cannot show a real fault. A fix is built and waits for review | both lanes, production           |
| D-06 | P2       | UNI-4242 | The enquiry pages never mention New Zealand                                                                                                       | both lanes, production           |
| D-07 | P2       | UNI-4197 | In an outage, sign-in blames the password                                                                                                         | local run, 21/12/2026            |
| D-08 | P2       | UNI-4199 | Support and password reset still show the old orange logo                                                                                         | lane A pictures                  |
| D-09 | P3       | UNI-4241 | Go Back on the page-not-found screen does nothing                                                                                                 | both lanes, production           |
| D-10 | P3       | UNI-4243 | The invitation and credential link pages ask search engines to list them                                                                          | both lanes, production           |
| D-12 | P2       | UNI-4247 | Pages send speed readings before anyone accepts the cookie banner, which says nothing loads until then                                            | lane B, confirmed in lane A log  |
| D-11 | P3       | UNI-4201 | Small follow-ups, including an invitation page that hangs when the network drops                                                                  | code                             |
