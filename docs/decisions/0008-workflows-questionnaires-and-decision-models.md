# 0008. Workflows, questionnaires, and hybrid decision-model agents

Status: accepted
Date: 2026-12-14

## Context

SMBs need verification flows they can configure in minutes without writing code, while still supporting risk-based branching, custom due-diligence questionnaires, and verifiable AI investigations.

Using large generative models alone for every yes/no classification, risk score, or match check is slow, expensive, and hard to calibrate. Conversely, deterministic code alone cannot read unstructured proof-of-address documents, compare a company's website against its declared activity, or triage noisy adverse media articles.

## Decision

- **Dual-mode workflows**: Every tenant can define reusable workflows in **Simple mode** (toggleable sequential steps: ID document, selfie/liveness, proof of address, questionnaire, company details, registry & ownership, sanctions/PEP/media screening, device & IP check) or **Advanced mode** (conditional rules and branching based on country, risk band, check outcomes, and questionnaire answers). Each workflow compiles to a versioned policy snapshot pinned on every case at creation time.
- **Dynamic questionnaires**: First-class questionnaire templates with sections, typed fields (short text, long text, single choice, multiple choice, date, number, boolean, country, file upload, statement), `AND`/`OR` conditional visibility rules, and compliance routing rules (for example routing high-risk funding sources to `ready_for_review` with an EDD flag).
- **Hybrid agentic pipeline**:
  - **System One decision models** (via the `DecisionModelAdapter`, implementing calibrated `noul`, `choice`, and `score` primitives such as TypeSafe Jev) handle fast, atomic, calibrated judgments: document quality and tamper cues, proof-of-address consistency, sanctions false-positive disambiguation, questionnaire risk classification, website-to-activity alignment, and adverse media relevance. Code combines those probabilities using explicit, auditable truth tables.
  - **Generative LLMs** (via the `ModelAdapter` backed by the Vercel AI SDK supporting OpenRouter, Vercel AI Gateway, and local Ollama) handle structured field extraction from documents and concise reviewer summaries.
  - **Code-enforced grounding**: Every claim in an agent recommendation must reference valid `evidence_id` values stored on the case. Claims with unresolved citations are rejected in code before storage or display. Untrusted document and web text is always isolated as labelled data.
  - **Deterministic fallback**: When no external decision model or LLM adapter is configured, deterministic checks (ICAO 9303 MRZ validation, registry lookups, official sanctions matching, device/IP rules, questionnaire routing) still run cleanly and hand structured evidence to reviewers.

## Consequences

- Policies and workflows remain readable, diffable JSON/code structures with strict version history.
- Calibration and routing decisions live in code where tests can assert every branch, rather than hidden inside free-form prompts.
- Operators get fast, low-cost AI triage when models are configured and zero-dependency core verification when they are not.
