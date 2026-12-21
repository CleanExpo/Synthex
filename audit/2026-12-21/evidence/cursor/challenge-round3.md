# Challenge of the other auditor’s PASS results, round 3

I looked at all 54 of the other auditor’s new screenshots. I then re-ran the same 54 cells on the new build, including spaces-only input on every invalid cell with a text box. I tried to break each PASS with a slow reply delayed by 3 seconds while typing or pressing again, Back and return, refresh, a second try after an error, and keyboard only with Tab and Enter.

My re-run marked 51 cells PASS and 3 cells FAIL. The three FAIL cells are the IntentScape invalid checks: twelve spaces are posted.

## Round 2 table, settled or still open

- J1-visitor-desktop-happy: settled. Their picture shows Message received, and a delayed double press still sent once.
- J1-visitor-desktop-invalid: still open. Their picture shows a real email and an empty message, not a blank name and a malformed email.
- J1-visitor-desktop-unexpected: settled. Their picture shows a plain mail-failure line and the typed message still in the box.
- J2-visitor-desktop-happy: settled. Their picture shows Message received on the support form, and a delayed double press still sent once.
- J2-visitor-desktop-invalid: still open. Their picture shows a real email and an empty message, not a blank name and a malformed email.
- J2-visitor-desktop-unexpected: settled. Their picture shows a plain mail-failure line and the typed message still in the box.
- J3-visitor-desktop-invalid: still open. Their picture shows a malformed address and no refusal.
- J3-visitor-desktop-unexpected: settled. Their picture shows a plain outage line, the address still typed, and no promise of a place.
- J4-visitor-desktop-invalid: settled. Their picture shows the kept note and a plain refusal that a website link is needed.
- J5-visitor-desktop-invalid: still open. Their picture shows “too short” and no refusal, and twelve spaces were posted on the live form.
- J5-visitor-desktop-unexpected: settled. Their picture shows a plain apology and the typed idea still in the box.
- J6-visitor-desktop-happy: settled. Their picture shows a labelled sample caption on screen.
- J6-visitor-desktop-invalid: settled. Their picture shows a blank business name and “Please type your business name.”
- J6-visitor-desktop-unexpected: settled. Their picture shows a plain caption error and no caption.
- J7-operator-desktop-invalid: still open. Their picture shows `not-an-email` on the sign-in form, with no visible refusal and no sign that the drafts page was remembered.
- J8-operator-desktop-invalid: still open. Their picture shows `not-an-email` and no visible refusal.
- J8-operator-desktop-unexpected: settled. Their picture shows an error, the address still typed, and no promise of a reset email.
- J9-reviewer-desktop-unexpected: settled. Their picture says the page could not open, the fault is on our side, and Try again is offered.
- J1-visitor-tablet-happy: settled. Their picture shows Message received, and a delayed double press still sent once.
- J1-visitor-tablet-invalid: still open. Their picture shows a filled name and a real email, not a blank name and a malformed email.
- J1-visitor-tablet-unexpected: settled. Their picture shows a plain mail-failure line and the typed message still in the box.
- J2-visitor-tablet-happy: settled. Their picture shows Message received on the support form.
- J2-visitor-tablet-invalid: still open. Their picture shows an address with no domain ending and an empty message, not a blank name and a malformed email.
- J2-visitor-tablet-unexpected: settled. Their picture shows a plain mail-failure line and the typed message still in the box.
- J3-visitor-tablet-invalid: still open. Their picture shows a malformed address and no refusal.
- J3-visitor-tablet-unexpected: settled. Their picture shows a plain outage line and the address still typed.
- J4-visitor-tablet-invalid: settled. Their picture shows the kept note and a plain refusal that a website link is needed.
- J5-visitor-tablet-invalid: still open. Their picture shows “too short” and no refusal, and twelve spaces were posted on the live form.
- J5-visitor-tablet-unexpected: settled. Their picture shows a plain apology and the typed idea still in the box.
- J6-visitor-tablet-happy: settled. Their picture shows a labelled sample caption on screen.
- J6-visitor-tablet-invalid: settled. Their picture shows a blank business name and “Please type your business name.”
- J6-visitor-tablet-unexpected: settled. Their picture shows a plain caption error and no caption.
- J7-operator-tablet-invalid: still open. Their picture shows `not-an-email` on the sign-in form, with no visible refusal and no sign that the drafts page was remembered.
- J8-operator-tablet-invalid: still open. Their picture shows `not-an-email` and no visible refusal.
- J8-operator-tablet-unexpected: settled. Their picture shows an error, the address still typed, and no promise of a reset email.
- J9-reviewer-tablet-unexpected: settled. Their picture says the page could not open, the fault is on our side, and Try again is offered.
- J1-visitor-phone-happy: settled. Their picture shows Message received, and a delayed double press still sent once.
- J1-visitor-phone-invalid: still open. Their picture shows an empty message and a refusal, with the name and email off screen.
- J1-visitor-phone-unexpected: settled. Their picture shows a plain mail-failure line and the typed message still in the box.
- J2-visitor-phone-happy: settled. Their picture shows Message received on the support form.
- J2-visitor-phone-invalid: still open. Their picture shows an empty message and a refusal, with the name and email off screen.
- J2-visitor-phone-unexpected: settled. Their picture shows a plain mail-failure line and the typed message still in the box.
- J3-visitor-phone-invalid: still open. Their picture shows a malformed address and no refusal.
- J3-visitor-phone-unexpected: settled. Their picture shows a plain outage line and the address still typed.
- J4-visitor-phone-invalid: still open. Their picture shows the refusal, but the note box looks empty, so it does not show that the text was kept.
- J5-visitor-phone-invalid: still open. Their picture shows “too short” and no refusal, and twelve spaces were posted on the live form.
- J5-visitor-phone-unexpected: settled. Their picture shows a plain apology and the typed idea still in the box.
- J6-visitor-phone-happy: settled. Their picture shows a labelled sample caption fully on the phone screen.
- J6-visitor-phone-invalid: settled. Their picture shows a blank business name and “Please type your business name.”
- J6-visitor-phone-unexpected: settled. Their picture shows a plain caption error and no caption.
- J7-operator-phone-invalid: still open. Their picture shows `not-an-email` on the sign-in form, with no visible refusal and no sign that the drafts page was remembered.
- J8-operator-phone-invalid: still open. Their picture shows `not-an-email` and no visible refusal.
- J8-operator-phone-unexpected: settled. Their picture shows an error, the address still typed, and no promise of a reset email.
- J9-reviewer-phone-unexpected: settled. Their picture says the page could not open, the fault is on our side, and Try again is offered.

## New disagreement

| Cell                       | Steps                                                                     | What happened                                                                                    |
| -------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| J5-visitor-desktop-invalid | Open `/intentscape`. Type twelve spaces. Press Find different directions. | The form posted the spaces. The page then said “Please describe your idea in a sentence or two.” |
| J5-visitor-tablet-invalid  | Same twelve-space check on a tablet.                                      | The form posted the spaces, then asked for a sentence or two.                                    |
| J5-visitor-phone-invalid   | Same twelve-space check on a phone.                                       | The form posted the spaces, then asked for a sentence or two.                                    |

The other auditor’s invalid contact, support, waitlist, IntentScape, sign-in and reset pictures still do not show the refusal the cell asks for. On the live forms, a blank name, a malformed email, and spaces-only text on `/contact` and `/support` are now refused, and nothing is mailed. Three spaces on `/intentscape` are refused before send. Twelve spaces are not.

## New defects, most serious first

1. **IntentScape sends a note made only of spaces.** On desktop, tablet, and phone, twelve spaces meet the 12-character minimum and are posted. The page then asks for a sentence or two. A person should be refused before anything is sent.

2. **Opportunity-map on a phone hides most of the kept note.** After a note with no website is refused, only the last word of the typed text stays on screen.

3. **Password-reset outage wording is stiff.** On `/forgot-password`, a valid address during the outage gets “Failed to process password reset request.” No email is promised, and the address stays typed.

4. **Remember me is oversized on tablet and phone.** On `/login`, the checkbox is a large empty square.

5. **`alex@example` is only refused after send.** On `/contact`, the browser allows the send. The page then says to check the name, email and message. Nothing is mailed.

## What I tried that did not break a PASS

- Contact and support: delay the API by 3 seconds, press again, refresh after success, Back and return, keyboard Tab and Enter, twelve spaces as the name, mail failure then a delayed retry.
- Waitlist: twelve spaces; a second try during the outage; refresh and Back.
- Opportunity map: twelve spaces; keyboard submit; Back and return.
- IntentScape: retry after the outage apology.
- Demo: delay the caption API and press again; keyboard generate; twelve spaces as the business name; HTML error then a real retry.
- Sign-in: drafts redirect, leave, Back, then twelve spaces with Enter.
- Forgot password: twelve spaces; keyboard submit during the outage; a second try.
- Testimonial: Try again with Enter, refresh, then Back and return during the outage.
