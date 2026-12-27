# Synthex independent audit findings

Paths in the task table matched the live app. No substitute routes were needed.

## 1. Sign-in shows the wrong message during an outage

- **Page:** `/login`
- **Device:** desktop, tablet, and phone
- **Steps:** Open `/login`, type a well-formed email and password, press Sign in while the database is down.
- Wording trimmed by Claude: the message shown is wrong. It is tracked in UNI-4197.

This is the failure recorded for `J7-operator-*-unexpected`.

## 2. Phone demo caption is below the fold

- **Page:** `/demo`
- **Device:** phone
- **Steps:** Open `/demo`, enter a business name, press Generate caption.
- **What a person sees:** The form stays on screen. The sample label is only partly visible at the bottom. The caption itself is off the screen, so the visitor has to scroll to read the answer.
- **What they should see:** The caption, and the sample label when it is a sample, fully visible without scrolling.

This is the failure recorded for `J6-visitor-phone-happy`. Desktop and tablet showed the caption on screen.

## 3. Support quick-action cards look clickable and do nothing

- **Page:** `/support`
- **Device:** seen on phone; the same cards are on tablet and desktop
- **Steps:** Open `/support` and tap Documentation, Video Tutorials, Live Chat, or Email Support.
- **What a person sees:** Cards with a pointer cursor and hover lift. Tapping Live Chat does not open a chat or change the page.
- **What they should see:** Either a real destination, or cards that do not look like buttons.

## 4. Password-reset outage wording is stiff

- **Page:** `/forgot-password`
- **Device:** desktop, tablet, and phone
- **Steps:** Enter a valid address and press Send Reset Instructions during the outage.
- **What a person sees:** “Failed to process password reset request.” The address stays typed, and no reset email is promised.
- **What they should see:** A plainer line that the service is unavailable and they can try again. The cell still passed because no email was promised and the address stayed.

## 5. Remember-me checkbox is oversized on smaller screens

- **Page:** `/login`
- **Device:** tablet and phone
- **Steps:** Open `/login`.
- **What a person sees:** The Remember me box is a large empty square, much bigger than a normal checkbox.
- **What they should see:** A small checkbox beside the label.
