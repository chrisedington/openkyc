# 0029. Model requests go only where the instance says, with the workspace's own key

Status: accepted
Date: 2026-12-15

## Context

Model requests carry case data: names, birth years, nationalities, company names, website text and news snippets ([ADR 0028](0028-decision-models-answer-together.md)). They go through each provider's own SDK, not `safeFetch`, so the address checks of [ADR 0024](0024-outbound-address-checks.md) do not cover them.

Two paths let a workspace steer them. A text model's saved settings could carry a `baseUrl`, which the investigation passed to the client, so an admin of any workspace could send case data to an address of their choosing, on the instance's own network included. Each SDK also reads a key from the environment when given none (`OPENROUTER_API_KEY`, `AI_GATEWAY_API_KEY`, `TYPESAFE_API_KEY`, and `OPENAI_API_KEY` for Ollama), so a key the operator set would be spent for whichever workspace reached that code without one. In `cloud` mode both cross from one workspace into what the operator controls.

## Decision

- A text model's settings are its summary model and judging models, nothing else. The save route refuses any other setting, and migration 0023 drops what was saved before.
- Hosted providers are reached at their own fixed addresses. Ollama is one server per instance, at `OLLAMA_BASE_URL`; a blank value means `http://127.0.0.1:11434/v1`.
- Every adapter is given the workspace's key as a string, so no SDK reads one from the environment. The model variables that only fed those fallbacks are removed from `.env.example` and compose.
- Model requests stay outside `safeFetch`: their addresses are fixed or the operator's, and the Ollama server is usually on a private network that the address checks would refuse.

## Consequences

- An install that pointed one workspace's Ollama at a server of its own loses that address on upgrade; set `OLLAMA_BASE_URL` instead. Every workspace on an instance shares that server.
- An operator can no longer give every workspace a model by setting a key in the environment. Each workspace saves its own key in Providers.
- A self-hosted OpenSanctions (`yente`) server remains a workspace setting, as its requests go through `safeFetch`.
