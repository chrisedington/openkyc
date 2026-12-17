# 0044. VerifyNow for South African ID checks, compared on the server

Status: accepted
Date: 2026-12-17

## Context

Record checks ([decision 0043](0043-record-checks.md)) started with Didit, which checks a South African ID number against Home Affairs for about $1.34. VerifyNow sells the same check from prepaid credit for R2.99 (about $0.17), and a real-time check with the holder's deceased and blocked status for R29.90. Unlike Didit's stateless request, VerifyNow's answer carries the record itself: the names, the date of birth and, for the real-time check, a photo.

## Decision

- **VerifyNow is a second record provider, behind the same adapter.** Its two checks, the ID check and the real-time Home Affairs check, are turned on one by one like Didit's. Each provider's settings take only its own checks.
- **It is sent only the ID number.** The specialist still needs the surname to plan the check, because the number alone shows only that it exists.
- **The record is compared on the server and dropped.**
  - The surname, first names and date of birth on record are compared with what the case holds, word by word for names and as a calendar day for the date. Only how each compared is kept, as with Didit. The names, the photo and every other value VerifyNow returns are read and then discarded.
  - The surname decides the comparison, so a full match needs the same words both ways. Particles such as "van" or "de" count for nothing, and one name inside the other is only a partial match. Given names match when every name the person gave is on record, since a record often holds more.
  - A surname or date of birth that differs fails the comparison. A partial match goes to a person.
  - An ID Home Affairs does not hold as valid, a holder it lists as deceased, an ID it has blocked, or a record with no surname to compare never passes.
  - Validity comes from the record's own flag, or from its status text ("ID Number Valid") when the flag is missing. An answer that says neither goes to a person.
  - A record that does not list the holder as deceased but gives a date of death goes to a person, not to a pass or a decline: the two contradict each other, and a person reads the record.
- **Two providers checking the same record in one country both run, and both bill.** What a workspace turns on is what runs. The setup checklist names each country where this happens, so the double charge is never silent.

## Consequences

- South African IDs can be checked for about an eighth of Didit's price.
- The record passes through the server's memory for each check, so the server, not the provider, is what keeps it from being stored. The adapter's tests check that no returned name or photo reaches the answer.
- A future direct Home Affairs connection can take this place behind the same adapter.
