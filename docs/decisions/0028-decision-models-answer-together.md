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
- **No answer, no judgment.** If any model fails or times out, the judgment fails and the investigation is retried. Past its time limit, the case goes to a person marked incomplete, as when a single model fails. A listed model that cannot be asked, for example because its provider has no API key, fails the investigation rather than being left out. The console refuses to save such a list.
- **Every provider save is audited,** including which models judge and whether a key changed. Before, only a provider's first save was recorded.

## Consequences

- Asking more models makes automatic approval rarer, never more common. That is the intent: a workspace adds models to catch more, not to approve more.
- Each judging model receives the data of every judgment: names, birth years and nationalities for screening; the document holder's name, document number and declared birth date; company names, declared activity and website text; and news titles and snippets. Each model's provider sees all of it. Local models through Ollama keep it in-house. See `docs/data-handling.md`.
- Cost and time grow with the number of models: one call per model for each screening hit, document and article. The models are asked in parallel.
- Disagreement does not yet have its own reason code or its own place on the case page. The case page will show each model's answer next. A policy rule that allows automatic approval only after two or more models judged is left for later.
