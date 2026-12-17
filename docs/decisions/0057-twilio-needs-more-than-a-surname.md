# 0057. Twilio needs more than a matching surname

Status: accepted
Date: 2026-12-17

## Context

Twilio can return `no_data_available` for individual identity attributes even when it recognises a phone number. The record adapter dropped those attributes, so an exact surname alone counted as a full match. It also counted a matching city as a full address when the street line was unavailable. A required record check marked passed can contribute to automatic case approval. [Twilio's Identity Match documentation](https://www.twilio.com/docs/lookup/v2-api/identity-match) describes these partial responses.

## Decision

A Twilio record check needs a compared surname and at least one other compared identity detail to pass. A street-line comparison is needed for the address result to count as a full match; a city or postcode alone is partial address evidence. Missing carrier data goes to human review rather than becoming a full match.

## Consequences

Cases whose carriers hold only a surname or coarse location no longer get a passing record check. A reviewer can use another check or ask for more evidence. Existing results are not rewritten.
