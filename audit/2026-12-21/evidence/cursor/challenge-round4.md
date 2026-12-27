# Challenge of the other auditor’s pictures, round 4

I re-ran all 54 cells on the new build, including twelve spaces on every invalid cell with a text box. All 54 cells passed on my own walk. IntentScape now refuses twelve spaces before anything is sent.

The 19 cells I last called still open are settled below. For each one: whether the product passed on my walk, and whether the other auditor’s new picture is enough on its own.

- J1-visitor-desktop-invalid: product yes. I left the name blank, typed a malformed email, then twelve spaces as the name and as the message; each was refused in plain words and nothing was mailed. Other picture enough on its own: no. It shows a real email, an empty message, and “Please check your name, email and message,” not a blank name and a malformed email.
- J2-visitor-desktop-invalid: product yes. The same blank name, malformed email, and twelve-space checks on `/support` were refused, and nothing was mailed. Other picture enough on its own: no. It shows a real email, an empty message, and a general check-your-details line.
- J3-visitor-desktop-invalid: product yes. A malformed address and twelve spaces were refused, and nothing was posted. Other picture enough on its own: no. It shows `not-an-email-b175d7a7` and no refusal.
- J5-visitor-desktop-invalid: product yes. “too short” and twelve spaces were refused with “Please describe your idea in a sentence or two,” and nothing was sent. Other picture enough on its own: no. It shows that refusal, but the box looks empty, so it does not show the short fragment, and it does not show that nothing was sent.
- J7-operator-desktop-invalid: product yes. A signed-out visit to the drafts page went to sign-in and remembered `/dashboard/content?tab=drafts`; a malformed email and twelve spaces were refused. Other picture enough on its own: no. It shows `not-an-email` on the sign-in form, with no visible refusal and no sign that the drafts page was remembered.
- J8-operator-desktop-invalid: product yes. A malformed email and twelve spaces on `/forgot-password` were refused, and nothing was posted. Other picture enough on its own: no. It shows `not-an-email` and no visible refusal.
- J1-visitor-tablet-invalid: product yes. Blank name, malformed email, and twelve spaces were refused on `/contact`, and nothing was mailed. Other picture enough on its own: no. It shows the name Sam O'Brien, a real email, an empty message, and a general check-your-details line.
- J2-visitor-tablet-invalid: product yes. The same invalid checks on `/support` were refused, and nothing was mailed. Other picture enough on its own: no. It shows an address with no domain ending, an empty message, and a general check-your-details line.
- J3-visitor-tablet-invalid: product yes. A malformed address and twelve spaces were refused, and nothing was posted. Other picture enough on its own: no. It shows `not-an-email-cf66336b` and no refusal.
- J5-visitor-tablet-invalid: product yes. “too short” and twelve spaces were refused before send. Other picture enough on its own: no. It shows “Please describe your idea in a sentence or two,” but the box looks empty and the picture does not show that nothing was sent.
- J7-operator-tablet-invalid: product yes. Sign-in remembered the drafts page; a malformed email and twelve spaces were refused. Other picture enough on its own: no. It shows `not-an-email`, no visible refusal, and no remembered drafts page.
- J8-operator-tablet-invalid: product yes. A malformed email and twelve spaces were refused, and nothing was posted. Other picture enough on its own: no. It shows `not-an-email` and no visible refusal.
- J1-visitor-phone-invalid: product yes. Blank name, malformed email, and twelve spaces were refused on `/contact`, and nothing was mailed. Other picture enough on its own: no. It shows an empty message and a refusal, with the name and email off screen.
- J2-visitor-phone-invalid: product yes. The same invalid checks on `/support` were refused, and nothing was mailed. Other picture enough on its own: no. It shows an empty message and a refusal, with the name and email off screen.
- J3-visitor-phone-invalid: product yes. A malformed address and twelve spaces were refused, and nothing was posted. Other picture enough on its own: no. It shows `not-an-email-09ee83ed` and no refusal.
- J4-visitor-phone-invalid: product yes. A note with no website was refused in plain words, the typed note stayed in the box, and twelve spaces were also refused. Other picture enough on its own: no. It shows the refusal, but the note box looks empty, so it does not show that the text was kept.
- J5-visitor-phone-invalid: product yes. “too short” and twelve spaces were refused before send. Other picture enough on its own: no. It shows “Please describe your idea in a sentence or two,” but the box looks empty and the picture does not show that nothing was sent.
- J7-operator-phone-invalid: product yes. Sign-in remembered the drafts page; a malformed email and twelve spaces were refused. Other picture enough on its own: no. It shows `not-an-email`, no visible refusal, and no remembered drafts page.
- J8-operator-phone-invalid: product yes. A malformed email and twelve spaces were refused, and nothing was posted. Other picture enough on its own: no. It shows `not-an-email` and no visible refusal.

## New defects

None. The IntentScape twelve-space send is fixed.

## Remaining defects, most serious first

1. Opportunity-map on a phone still hides most of the kept note. After a note with no website is refused, only the last word stays on screen.
2. Password-reset outage wording is still stiff: “Failed to process password reset request.”
3. Remember me is still an oversized square on tablet and phone.
4. `alex@example` is still only refused after send on `/contact`. Nothing is mailed.
