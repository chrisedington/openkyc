# 0045. Twilio Identity Match: a person's details against their mobile carrier's records

Status: accepted
Date: 2026-12-17

## Context

Record checks ([decision 0043](0043-record-checks.md)) compare a person's details with government, credit and address records. Twilio Lookup's Identity Match compares them with what the person's mobile carrier holds for their phone number, in the United States, Canada, the United Kingdom and five European countries. It is a different kind of evidence from a credit file, useful where a person has no credit history. Twilio prices it on request, and except in the United States and Brazil it works only once each country's carriers approve the account.

## Decision

- **Twilio is a third record provider, behind the same adapter.** It has one check per country, each turned on by itself. A check runs only for a person whose phone number is from that check's country, judged by its calling code. A number from anywhere else is never sent, because another country's carriers cannot answer for it.
- **Brazil is left out.** Its carriers need the address in a format of their own that the application does not hold.
- **The key is an API key SID and its secret, written as `SID:secret`.** The server refuses a key in any other form, so a key that cannot sign a request is never saved.
- **Twilio's API takes the details in the request's query string.** This is the only way its API accepts them. The request goes over TLS to Twilio's fixed address, but Twilio may log the URL as part of its own records. The notice already tells the person that their details, phone number included, may be sent to a verification service.
- **Only an exact match passes.** Twilio's "high partial" and "partial" levels go to a person, as does an answer in which the carrier holds no name to compare. The address's parts (street, city, postcode) are read as one result.
- **A country Twilio has not approved for the account answers as unavailable, saying so.** A missing detail Twilio needs for a country answers as refused.

## Consequences

- A workspace can confirm a person's details against carrier records where it has Twilio approval, paying Twilio's price per check.
- The approval is Twilio's to give. OpenKYC cannot tell an unapproved country from a misconfigured key until a check runs, and then the case says which it is.
