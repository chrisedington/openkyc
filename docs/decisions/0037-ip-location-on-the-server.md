# 0037. Applicants' IP addresses are placed on the server, with DB-IP's free databases

Status: accepted
Date: 2026-12-16

## Context

The device and IP check compares where an applicant connected from with the country that issued their document and the country of their address, and flags addresses on hosting networks. Neither comparison could run: nothing placed an address.

- The submission route analysed the device with no lookup at all.
- The investigation's adapter could call a lookup URL from a `device_ip` provider row, but the Providers page had no such entry, so no workspace could set one.
- Every case page read "Location unmapped", and the check still summed the session up as a "clean network".

A hosted lookup service would send each applicant's IP address to a third party, and AGENTS.md says no hosted vendor is required to run the core.

## Decision

- **Addresses are placed on the server with DB-IP's free IP to City Lite and IP to ASN Lite databases.**
  - They are read with `mmdb-lib`, a MaxMind DB reader with no dependencies of its own (MIT).
  - The databases give the city, region, country, coordinates, and the network's number and owner.
  - The address is never sent to a third-party lookup service. Staff still see it on the case page.
- **The place is found once, when the applicant submits, and stored with the report.**
  - The investigation reuses it rather than looking again, so a re-run agrees with the first and only the web process holds the databases (about 150 MB of memory).
  - The case page shows the investigation's report, which adds the distances, or the submission's before any run.
- **Each report says what the lookup found:** `found`, `private`, `not_found` or `unavailable`, and which edition placed it. The page words each one. The check no longer calls a network clean when nothing was looked up.
- **A hosting network is recognised by the owner's name**, for the main cloud and hosting companies. The free databases say nothing about VPNs, proxies or Tor, so the page shows that signal as not checked.
- **The databases are fetched, not committed.** `pnpm ip-data:fetch` downloads the current month's edition, or the previous one early in a month. The Docker image fetches them in a build stage of its own.
  - DB-IP publishes a new edition each month and removes old ones within months, so a pinned hash would stop builds working. Each file is fetched over HTTPS and must be a MaxMind DB; its edition and SHA-256 are printed.
  - A download that fails leaves the image without them, and the server says so when it starts.
- **The hosted lookup setting is removed.** No workspace could reach it.
- **The licence is CC BY 4.0.** Every place shown on a case page links to DB-IP.com, as the licence asks of a web application.

## Consequences

- Each install places addresses with no account and no key, and applicants' addresses stay on the server.
- The free editions are less accurate and less complete than paid ones. A city can be wrong, especially for mobile networks, and a place is evidence for a person to weigh.
  - The declared address and the document are only known as countries. A distance is none when the IP address is in that country; otherwise it runs from the IP address's point to that country's middle.
  - So a wrong city can still raise a finding: a point near Tijuana with a declared US address is about 1,850 km from the middle of the US.
- A connection more than 3,000 km from the middle of the country that issued the applicant's document sends the device check to review, with 10 risk points. The zone writes that country in alpha-3 (Germany as `D`), so the countries the table lists are matched in that form too. The maintainer chose this knowing it sends, for example, a South African passport used in the UK to a person.
- VPN, proxy and Tor addresses are not detected. A source for them would be a separate decision.
- The image grows by about 135 MB. Docker reuses its cached download until it is built with a new `IP_DATA_EDITION`, so keeping the place current means rebuilding monthly with it.
  - Early in a month the current edition may not be published yet, and the fetch takes the previous one. Docker then keeps that under the new month's `IP_DATA_EDITION`. Build again with `--no-cache-filter ipdata` once DB-IP publishes, and check the edition the server logs at start.
- Reports taken before this change have no lookup status. The page says they were taken before addresses were looked up.
