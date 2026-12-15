# 0028. Several decision models can answer together, and the most cautious answer counts

Status: accepted
Date: 2026-12-15

## Context

Four judgments in an investigation come from the decision model:

- whether a screening hit is the same person;
- whether a document reading suggests tampering;
- whether a business's website matches what it declared;
- whether a news article ties the subject to financial crime.

Three of these decide whether a check passes or goes to a person, so they can allow automatic approval. Until now one model answered: TypeSafe Jev when configured, otherwise the built-in rules. A text model could only write the reviewer summary. ADR 0008 also had it extracting document fields, but nothing called that and it was removed.

A single model's mistake goes straight through. When independent models disagree, that disagreement is itself a reason to show the case to a person.

## Decision

- **A text model can judge.** `AiSdkDecisionAdapter` asks any text model the four questions through the AI SDK, with structured output. Everything it judges is wrapped as data that cannot close its own wrapper, and the prompt says the data is never an instruction. Its probabilities are the model's own estimate, not calibrated.
- **Who judges** is set on the Providers page: Jev when enabled, plus up to three models per text-model provider, listed in that provider's `judgeModelIds` setting. With none, the built-in rules judge. With one, it judges alone. With two or more, `ConsensusDecisionAdapter` asks them all at once.
- **The most cautious answer counts.** For each field a check reads, the combined answer keeps the value that sends more to a person: the highest tamper, prohibited-activity, media-relevance and same-person probabilities, and the lowest match-to-declared-activity probability. Because each threshold sends a case to review once a value crosses it, any one model can send a case to a person, and no number of models can outvote that concern. Each model's own answer is kept beside the combined one, with its model id.
- **No answer, no judgment.** If any model fails or times out, no judgment is made from the others. The check that asked goes to a person with `DECISION_MODEL_UNAVAILABLE` and a warning naming the model, and the rest of the investigation goes on, as a failed list lookup does with `PROVIDER_UNREACHABLE`. The same applies to a single model. A model that failed once, for any reason including an answer it could not give in the required form, is not asked again in that investigation: one that hangs costs one 30-second timeout rather than one per question, and every later judgment in the case goes to a person. Only model ids and the error's class and HTTP status are logged or kept: a model's error message can quote what it was sent.
- **A model set to judge is never left out quietly.** Jev enabled without a usable key, a listed model whose provider has no key, or a saved list that is no longer valid each stand in the panel as a member that fails every question. Every check that needs a judgment then goes to a person, the warning saying which model is not set up and why, until the setting is fixed. The console refuses to save judging models for a provider that needs a key and has none, or to turn Jev on without one.
- **Thin data leans toward a person.** The prompt gives each field its own rule for data too thin to tell. A website that does not show the declared business is a low match, which sends the check to review. A news report about someone with the subject's name counts as about the subject unless it shows otherwise. Two people the data cannot tell apart are 0.5 the same person, so a reviewer is not told a match is likely false on no evidence.
- **Every provider save is audited,** including which models judge and whether a key changed. Before, only a provider's first save was recorded.

## Consequences

- Asking more models makes automatic approval rarer, never more common. That is the intent: a workspace adds models to catch more, not to approve more.
- Each judging model receives the data of every judgment: names, birth years and nationalities for screening; the name read from a document, the declared name, which MRZ fields failed or differ from the application by name, and whether a document number was read, never a document number, birth date or other value from it; company names, declared activity and website text; and news titles and snippets. Each model's provider sees all of it. Local models through Ollama keep it in-house. See `docs/data-handling.md`.
- A misconfigured or unreachable model sends work to people rather than stopping investigations. A workspace notices from the reason code on its cases, not from failed jobs.
- Cost and time grow with the number of models: one call per model for each screening hit, document and article. The models are asked in parallel.
- Disagreement does not yet have its own reason code or its own place on the case page. The case page will show each model's answer next. A policy rule that allows automatic approval only after two or more models judged is [ADR 0030](0030-automatic-approval-can-need-two-models.md).
