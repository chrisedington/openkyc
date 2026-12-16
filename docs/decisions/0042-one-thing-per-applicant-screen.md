# 0042. One thing per applicant screen, and the notice in layers

Status: accepted
Date: 2026-12-16

## Context

The hosted flow said too much. The notice opened with a list and five paragraphs before a checkbox and a button. Each step had a heading and a lead, then a card with its own title, instructions and a note. A disabled Continue sat under the step's own button, so two large buttons competed on every screen. Most of that text was true but not needed to do the step, and on a phone it pushed the one useful action down the screen.

## Decision

- **A step is a heading and the step.** A heading names the step, with a lead only where the step needs one (company details). The card shows a drawing of what to photograph and one line on how. Notes on what happens to a file are left to the notice.
- **One button at a time.** The step's own button (Take a photo, Choose a file, Start camera) does the asking. Continue appears only once the step can go on, and on an optional step Skip for now stands in for it in a quieter style. Back is an arrow in the header.
- **Tips when they help.** The selfie's tips show after a try fails, not before the first.
- **The notice is shown in layers** (version 3 of `consentNotice`, shorter in its title, lead and list):
  - The first layer is what the person will be asked for, then the sentence they agree to, directly above the button that agrees.
  - The rest of the notice (the face, screening, device details, retention and the business's privacy policy) is under "How your data is used", on the same screen, one tap away.
  - The hash the server keeps still covers the whole notice, as [0019](0019-applicant-consent.md) sets out. What changes is how it is laid out, not what is recorded.
- **Agreeing is pressing "Agree and continue"** under the agreement sentence, which is the button's accessible description. The separate checkbox is gone: the button is the deliberate act, and it no longer comes disabled behind a box to tick first.

## Consequences

- Each screen has one clear next action, and the flow fits a phone screen without scrolling on most steps.
- A person who wants the detail before agreeing opens "How your data is used". Someone who agrees without opening it has still been shown the full notice on that screen.
- Removing the checkbox is a judgement on what explicit agreement needs: a specific statement and a separate action to agree to it. A business that wants a tick box for its own reasons would need it back, and a change here gets a maintainer's review, like the rest of consent.
