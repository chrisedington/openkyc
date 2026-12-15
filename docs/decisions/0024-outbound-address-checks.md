# 0024. Outbound calls connect only to addresses checked after DNS

Status: accepted
Date: 2026-12-15

## Context

Three kinds of outbound call go to an address someone outside the server chose: webhooks (a workspace admin), the business website a KYB check reads (an applicant), and data providers (an operator). `safeFetch` refused a URL that named a private address outright, but it never resolved the host name. A public name with a DNS record pointing at `127.0.0.1`, a private network or the cloud metadata service at `169.254.169.254` passed, and the call went there. A record that changed between a check and the connection (DNS rebinding) would have passed a check that did resolve it.

The address check also compared strings. The URL parser writes `[::ffff:127.0.0.1]` as `[::ffff:7f00:1]`, which passed, and real host names such as `fdic.gov` were refused because they start with `fd`.

## Decision

- Addresses are checked with the runtime's `net.BlockList`: private, loopback, link-local, shared, reserved, documentation and multicast ranges are refused, in IPv4, IPv6 and the IPv6 forms that carry an IPv4 address (mapped, NAT64, 6to4).
- `safeFetch` resolves the host itself, through the `lookup` hook of `node:http` and `node:https`. Every address the name resolves to must pass, and the socket connects to one of the addresses that passed, so nothing can change between check and connect. TLS still verifies the certificate against the host name. Each redirect is checked the same way.
- Webhook deliveries follow no redirects: a `3xx` is recorded as the answer. Re-sending a signed body to wherever a redirect points is not what the receiver configured.
- Operators can allow private networks with `OUTBOUND_ALLOWED_NETWORKS`, a list of CIDR ranges, for receivers on their own network. Cloud metadata addresses are refused whatever it says. A list the server cannot read stops the boot.
- Tests inject a resolver; no test resolves a real name.

## Consequences

- A self-hosted install that sent webhooks to a private host name (`http://backend:8080` on the same Docker network) now needs that network in `OUTBOUND_ALLOWED_NETWORKS`. The delivery says it was blocked, and the self-hosting guide names the setting.
- In cloud mode the list should stay empty: every workspace's webhooks could reach the networks on it.
- Outbound calls no longer use `fetch`, so they ignore `HTTP_PROXY` and similar settings. No guide mentioned them; an egress proxy would need to be added to `safeFetch`.
- Responses are not decompressed. Requests do not ask for compression, so servers send plain bodies.
