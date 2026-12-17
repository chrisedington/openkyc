# 0046. The hosted flow asks for the home address the business did not send

Status: accepted
Date: 2026-12-17

## Context

Proof of address is compared with the person's declared address, and record checks of where someone lives (credit bureaus, address and phone files) need it to be asked at all ([decision 0043](0043-record-checks.md)). Until now the address could only come from the business that opened the case. Many do not hold one: a platform onboarding merchants knows the store's address, not the home address of the person verifying. Their cases sent proof of address to a person, and their UK and US record checks were never asked.

## Decision

- **A person's hosted flow asks for their home address when one of its steps compares it and the business sent none.** The steps that compare it are proof of address and the records check. It is the first screen after the notice, since the documents that follow are checked against it.
- **The business's address wins.** An address the business sent is never shown to the person to change: the profile route keeps what the business gave, as it does for every other detail.
- **The notice says so.** When the flow will ask, "Your home address" is the first thing the notice lists. The page and the agreement check work out the same notice, so the agreement records what the person read.
- **A street, a town and a country are needed to go on.** The country is chosen by name from a list, so the checks can read it. The unit, region and postal code are optional, because some countries have none.
- **The step stays in the flow once shown,** so answering it does not shift the steps after it.

## Consequences

- Integrations that hold no address still get proof-of-address comparisons and record checks of residence.
- What the person types is their claim, not evidence. The record check already says which details were typed rather than read off a document, and a proof of address is what checks the claim.
- One more screen for people whose business did not send their address.
