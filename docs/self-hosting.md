# Self-hosting

OpenKYC runs on one host with Docker Compose. Read [Limitations](#limitations) before you use it with real applicants.

## What runs

| Container | What it does |
| --- | --- |
| `web` | The reviewer console, the hosted applicant flow and the REST API. Reads documents and runs the selfie challenge as photos arrive. |
| `worker` | Investigations (screening, registries, the document and face checks), state-machine timers, webhook delivery and retention purges. Every hour (`RETENTION_SWEEP_MS`) it deletes stored files past the date their policy gives them, removes the personal data of closed cases whose policy period after closing has passed, and deletes webhook delivery records older than 30 days, then the finished jobs that sent them (a webhook job holds the event it sent, the case's metadata included). It uses the same image as `web` with a different command. Without it, webhooks are never sent: **Settings → Webhooks** shows each one as waiting. |
| `postgres` | PostgreSQL 17. Holds cases, policies, the append-only audit log and the job queue. |
| `caddy` (optional) | Fetches TLS certificates and proxies to `web`. Turned on with `--profile tls`. |

Evidence files are encrypted with a per-tenant key before they are stored. By default they go to a Docker volume shared by `web` and `worker`. Set the `S3_*` variables to use any S3-compatible store instead.

The image includes the face and OCR models, checked against the SHA-256 hashes pinned in `packages/vision/models.json`. The running server downloads nothing.

## Requirements

- A Linux host, x86-64 or arm64, with Docker and Compose v2.
- Memory: in the end-to-end suite, the `web` container peaked at about 360 MB with the face models and OCR loaded. The worker loads the same models. A host with 2 GB of memory leaves room for Postgres and spikes.
- A domain name and ports 80 and 443 if you use the bundled Caddy for TLS.

## Install

1. Copy the example settings and fill in the three secrets:

   ```sh
   cp .env.example .env
   openssl rand -hex 32   # BETTER_AUTH_SECRET
   openssl rand -hex 32   # OPENKYC_MASTER_KEY
   openssl rand -hex 16   # POSTGRES_PASSWORD
   ```

   Store `OPENKYC_MASTER_KEY` in a password manager or secrets store as well. Without it, no stored evidence or tenant key can be decrypted.

2. Set `APP_URL` to the address people will use, such as `https://verify.example.com`. Every link OpenKYC sends is built from it, never from request headers. `http://localhost:3000` is accepted for a trial on one machine.

3. Start the stack:

   ```sh
   # Behind your own reverse proxy, or for a local trial:
   docker compose up -d --build

   # With TLS from the bundled Caddy:
   OPENKYC_DOMAIN=verify.example.com APP_URL=https://verify.example.com TRUST_PROXY_HOPS=1 \
     docker compose --profile tls up -d --build
   ```

4. Claim the instance. The `web` log prints a one-time setup link: `docker compose logs web`. For an unattended install, set `OPENKYC_SETUP_TOKEN` to at least 24 random characters and open `/setup?token=…`. With `DEPLOYMENT_MODE=self_hosted`, the default, sign-up closes once the first owner exists. Everyone else joins by invitation.

### Behind a reverse proxy

Set `TRUST_PROXY_HOPS` to the number of proxies in front of `web`: 1 for the bundled Caddy, 1 for a single nginx or load balancer. OpenKYC reads the client address from `X-Forwarded-For` only across that many hops. It uses that address for rate limits and the device and IP check. Leave it at 0 when nothing is in front, or anyone could choose the address they appear to come from.

Keep `WEB_BIND` on `127.0.0.1` when a proxy on the same host fronts the app.

## Check the installation

```sh
# The web server and its database connection:
curl -fsS http://127.0.0.1:3000/api/health

# The models, and the face, MRZ and barcode readers, without network access:
docker compose exec web bun packages/vision/scripts/self-check.ts

# Settings and database:
docker compose exec web bun run packages/db/src/doctor.ts

# All three containers should report healthy:
docker compose ps
```

The worker's health check passes while its job loop has reached the database in the last five minutes.

A job the worker was running when it stopped runs again:

- `docker compose stop` and upgrades give the worker two minutes to finish the job it is on.
- A job cut off anyway, by a crash or a killed container, is released five minutes after its worker last reported in. It is then retried like any error, after the same delay.
- A job that takes its worker down every time it runs fails once its attempts are used up, and the worker logs `jobs.stalled_released`.
- Webhooks are delivered at least once, so a delivery cut off mid-send can arrive twice. Receivers drop the copy by its event `id`.

## Brand the applicant page

**Settings → Workspace** sets what applicants see: your name, a logo, a colour and a link to your privacy policy, with a preview as you change them. The logo is redrawn on the server as a small PNG. The colour must be dark enough to see on white. The privacy policy, an https:// address, is linked from the notice applicants agree to before they start.

## Add your team

The first owner invites everyone else from **Settings → Team**. Each invitation has a role and works for 48 hours. Only someone who proves they own the invited address can use it, by an emailed sign-in code or a verified Google account. Someone joining with a new account adds their name as they accept.

Invitations need one of those two ways in:

- **Email** (`SMTP_HOST` and the other `SMTP_*` settings): the invitation and the sign-in codes are emailed. With `SMTP_USER` and `SMTP_PASS` set, the relay must use TLS: port 465, or STARTTLS on 587. OpenKYC will not send a password over an unencrypted connection. A sign-in code goes only to an address that has an account, has a pending invitation, or may sign up. Asking again within 10 minutes resends the same code; after that a new one is issued, so no code lives past 20 minutes. One address gets at most 5 codes an hour from any one client, and 20 in all; past that, whoever asks is told to wait, whether or not the address has an account. Passwords are not reset by email: someone who forgot theirs signs in with an emailed code instead.
- **Google** (`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`): without email, the console shows each invitation link to pass on yourself, and the person signs in with the Google account for the invited address.

With neither, a production server writes no sign-in codes anywhere, so the Team tab explains this instead of offering invitations. Outside production, the codes appear in the server log.

Second approvals need someone other than the first reviewer, with the senior reviewer, admin or owner role. Invite at least one before turning on a policy that asks for them.

### A lost authenticator app

Anyone can set up an authenticator app under **Settings → Security**. Sign-in then asks for its code after a password or an emailed code. Setting it up shows ten recovery codes, each of which stands in for the app once, and new ones can be made there at any time.

Someone who has lost both the app and their recovery codes needs you. First make sure it is them, through a channel you already trust: this lets them in with their emailed code or password alone. Then run:

```sh
docker compose exec web bun run packages/db/src/reset-second-factor.ts someone@example.com
```

It removes their authenticator app, ends their sessions and forgets the browsers they trusted. Each workspace they belong to records it in its audit log. They sign in again and can set the app up anew. Workspace admins cannot do this from the console ([0036](decisions/0036-second-factor-without-a-password.md)).

## What leaves the server

OpenKYC sends nothing to its authors and runs no analytics. Outbound connections go only to:
- the data providers a tenant turns on in Settings (registries, sanctions lists, media search, models)
- webhook endpoints
- the website a business gives during a KYB check
- your SMTP server
- Google, if you set up Google sign-in

Webhooks, providers and website checks reach only public addresses. OpenKYC resolves the host name itself and connects to an address it checked, so a name that points at a private network, loopback or a cloud metadata service is refused, however the DNS record changes. If a webhook receiver runs on your own network, list that network in `OUTBOUND_ALLOWED_NETWORKS` as CIDR ranges, such as `172.18.0.0/16` for a Docker network. Leave it empty in `cloud` mode, where every workspace's webhooks could reach it. Metadata addresses stay refused either way ([ADR 0024](decisions/0024-outbound-address-checks.md)). These calls connect directly to the address they checked, so they ignore `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY`: the `web` and `worker` containers need direct outbound access to your webhook receivers and to the data providers you turn on (registries, screening, news and the IP lookup). Model providers and Google sign-in use Bun's own `fetch`, which does follow those settings.

Model requests do not go through these checks; instead, no workspace chooses where they go. They reach OpenRouter, Vercel AI Gateway and TypeSafe at their own addresses with the workspace's own key, and Ollama at the instance's `OLLAMA_BASE_URL`, which may be on your network. Keys set in the instance's environment are never used for a workspace.

ONNX Runtime, which runs the face models, would send usage telemetry to Microsoft unless `ORT_DISABLE_TELEMETRY=1` is set when it loads. The image sets it. Outside Docker, keep it in `.env` and in the environment of any process you start yourself. If it is missing, the face checks stay off rather than load with telemetry, and those checks go to a person. The vision self-check fails when the switch is missing.

## Sanctions lists

Screening runs against OpenSanctions or a self-hosted `yente` when a workspace turns one on in Providers. OpenSanctions' hosted service needs an API key, made on its account page. A self-hosted `yente` needs none: save its address as the provider's `baseUrl` setting through `PUT /api/v1/providers`. Without either, screening uses the workspace's own lists, and one workspace's lists never affect another's screening. Until a workspace has a list, screening cannot run: each case's sanctions check goes to a person instead of passing. The cases page shows a setup checklist until screening has a source, the New verification dialog warns, and each case checked without a source says so on its page. None of them stops a case being created. Providers shows the same checklist as "What each check uses".

If the hosted provider reports that credits have run out, OpenKYC stops asking about the remaining names in that case. The sanctions check goes to a person with `SCREENING_CREDITS_EXHAUSTED`. Earlier matches remain available for review. Dismissing them cannot complete a missing lookup. A rate limit or other refusal also leaves the check incomplete. OpenKYC never switches to a different list on its own.

After restoring access, an owner or admin can open the queued case and choose **Run the checks again** while the applicant's files are still available. This repeats the investigation and can use credits for names screened before. Adding credits alone does not rerun a case.

![An incomplete screening check with instructions for restoring credits](assets/screening-credits.png)

Record checks compare a person's details with government registers, credit bureaus and address and phone records in their country. They are paid: Didit bills each check that runs, from the workspace's own prepaid credit. South African ID numbers can also be checked against Home Affairs through VerifyNow, at a lower price per check. Twilio Identity Match checks a person's details against their mobile carrier's records in the United States, Canada, the United Kingdom, Germany, France, Italy, Spain and the Netherlands; Twilio must approve the account for each country but the United States, and its key is saved as `SID:secret`. To use them, add a Didit or VerifyNow API key on the Providers page, turn on the checks for the countries you serve, and add the records check to a person's flow. Each check runs only for people from its country, and only when the case has the details it needs. Requests are stateless, so Didit keeps no session; the case keeps whether each detail matched, never the record. See [decision 0043](decisions/0043-record-checks.md).

Nothing downloads lists for you. Export the lists you screen against to CSV and import each one under a name on the **Screening lists** page, which shows every list with its people, businesses and when it was last updated. Admins import and remove lists; everyone in the workspace can see them. The first row names the columns, in any order, separated by commas, semicolons or tabs. `id` and `name` are needed; the others are optional:

```
id,name,type,program,nationality,birth_year
1001,Invented Person,individual,FIXTURE,UTO,1961
1002,Invented Trading Co,entity,FIXTURE,,
```

To import from a script, post the same file with an admin's session:

```bash
curl -X POST https://verify.example.com/api/v1/sanctions/import \
  -H 'Content-Type: application/json' -b "$SESSION_COOKIE" \
  -d "$(jq -n --arg csv "$(cat list.csv)" '{sourceList: "UN Consolidated", csv: $csv}')"
```

Importing a list again replaces every entry under that name, so people who were delisted stop matching. A name that differs from an existing list's only in capitals is refused, so one list is not loaded twice. Rows with no id or no name are left out, and the answer gives their row numbers, counting the header as row 1. Rows of type `entity` or `company` screen businesses, and all others screen people. Every row is recorded as a sanctions entry. A file can be up to 5 MB; split a longer list and import each part under its own name. Removing a list stops screening against it; matches already found on cases stay. Imports and removals are recorded in the audit log. Upgrading to the version that made the lists per workspace empties them: import the lists again afterwards.

## Models

Nothing needs a model. Without one, built-in rules make four judgments in each investigation, and a built-in summary describes each case for reviewers:

- whether a screening hit is the same person;
- whether a document reading suggests the document was altered;
- whether a business's website shows what it declared;
- whether a news article is about the subject and reports financial crime.

The **Models** section of **Providers** says who makes them now. An admin can change it:

- **TypeSafe Jev** answers the judgments with calibrated probabilities. It needs an API key and cannot be turned on without one.
- **OpenRouter**, **Vercel AI Gateway** and **Ollama** reach text models. Under each, a summary model writes the summary reviewers read at the top of each case, and decides nothing; up to three judging models answer the judgments. Each field offers the provider's own list of models, with each model's context window and price where the provider gives them, and still takes an id typed in full. A listed model shows by name, with its id beside it. Set `MODEL_LISTS=off` to stop the server reading OpenRouter's and Vercel AI Gateway's lists, for an install that must make no such outbound calls; admins then type model ids. A model that cannot answer in the fixed shape both jobs need is marked **Unsuitable** and comes last. **Use the recommended setup** on OpenRouter and Vercel AI Gateway fills in Claude Opus 5.5 to write the summary and Claude Opus 5.5, GPT-6.3 Astra and Gemini 4 Carbon to judge, one from each of three vendors; nothing changes until **Save**. OpenRouter and Vercel AI Gateway need a key before their models can be chosen. Ollama needs no key. Every workspace's Ollama models use the one server at `OLLAMA_BASE_URL`: its OpenAI-compatible address as the `web` and `worker` containers reach it, such as `http://ollama:11434/v1` for an `ollama` service on the same Docker network. Left empty, it is `http://127.0.0.1:11434/v1`, which inside a container is the container itself.

With two or more judges, each is asked every question and the most cautious answer counts, so any one of them can send a check to a person ([ADR 0028](decisions/0028-decision-models-answer-together.md)). Under each check and possible match they judged, the case page lists what each model found, read against the line that check decides on, and says whether they agree. If a judge does not answer, or is set up but cannot be asked, the checks that needed it go to a person with the reason code `DECISION_MODEL_UNAVAILABLE`, and the page names the judge and why. Every member can see who judges; only admins change it, and every change is recorded in the audit log.

A policy can approve cases on its own only when two or more models judge: turn on **Only when two or more models judge** under the policy's automatic approval. With fewer that can judge, the built-in rules included, every case under that policy waits for a person, and the policy page says how many can (a model set up without a usable key counts as none; [ADR 0030](decisions/0030-automatic-approval-can-need-two-models.md)).

Each judge receives what its judgment needs: names, birth years and nationalities, the name read from a document, company names, website text and news snippets. [Data handling](data-handling.md) lists it in full. Use Ollama to keep it on your own servers.

## Upgrades

Database migrations are versioned and run when `web` or `worker` starts, one process at a time under a Postgres advisory lock. To upgrade:

1. Back up first (see below).
2. Fetch the new version of this repository.
3. Run `docker compose up -d --build`.

Each migration runs once. A failed migration stops the container from starting; it does not run half-applied.

Migration 0026 allows one saved row per provider in a workspace. It can stop with `could not create unique index "provider_configs_tenant_provider_key"`. That means a provider was saved twice, and both copies are turned on or hold a key. The migration cannot read keys, so it cannot tell which copy works. The error names the workspace, family and provider. List the copies:

```sh
docker compose exec postgres psql -U openkyc openkyc -c "SELECT id, enabled, encrypted_credentials IS NOT NULL AS has_key, updated_at FROM provider_configs WHERE tenant_id = '<workspace>' AND family = '<family>' AND provider = '<provider>'"
```

Delete the copy you do not want with `DELETE FROM provider_configs WHERE id = '<id>'`, then start again with `docker compose up -d`. If you cannot tell which key works, keep either one and enter the key again on the Providers page.

## Backups and key rotation

- Back up Postgres (`docker compose exec postgres pg_dump -U openkyc openkyc`) and the evidence store together. The store is the `evidence_storage` volume, or your S3 bucket. A database without its files, or files without the database, cannot be restored on their own.
- Keep `OPENKYC_MASTER_KEY` apart from the backups. It wraps every tenant's key.
- To rotate the master key:
  1. Put the current key in `OPENKYC_MASTER_KEY_READ_KEYS`. It takes a comma-separated list.
  2. Set a new `OPENKYC_MASTER_KEY`.
  3. Restart.

  Existing tenant keys stay readable, and new ones are wrapped with the new key.

- If a provider key saved in a workspace cannot be read, the investigation treats it as missing, and the checks that need it go to a person. This happens when the stored value was damaged, or was encrypted under a workspace key that has since been replaced, as after restoring `provider_configs` without `tenant_keys`. The server logs `provider.credentials_unreadable` with the workspace and provider. The Providers page says so on that provider; an admin pastes the key again and saves.

## Building and testing the image yourself

```sh
docker build -t openkyc:local .
pnpm test:e2e:image
```

`pnpm test:e2e:image` tests the image in three steps:
1. The vision self-check, with networking off.
2. A boot in production mode.
3. The full end-to-end suite against the container.

It needs the development Postgres from `docker-compose.dev.yml` and the Playwright browser (`pnpm exec playwright install chromium`).

`pnpm test:e2e:compose` then tests `docker-compose.yml` itself, as an operator runs it: production mode, generated secrets, its own Postgres, and the web and the worker in their own containers sharing the evidence volume. The owner claims the instance and opens a KYC case, the applicant finishes it on a phone, and the worker checks it. The stack and its volumes are removed afterwards, whatever the outcome. It uses port 3180 (`E2E_COMPOSE_PORT` to change it).

CI runs both on every pull request.

## Self-hosted and cloud mode

`DEPLOYMENT_MODE` chooses how accounts are created; the code is the same:

- `self_hosted` (default): one organisation claims the instance at first boot, then invites its team.
- `cloud`: anyone can sign up and create a workspace. Each workspace is a separate tenant, with its own encryption key, API keys and webhooks ([ADR 0033](decisions/0033-cloud-sign-up.md)).

### Running a cloud server

People sign up from **Create a workspace** on the sign-in page. They enter their email, type the code sent to it, then name their workspace and become its owner. There is no password to choose; they can add a passkey under **Settings** afterwards. The workspace switcher offers another workspace, up to the limit.

- **Email is required.** Production refuses to start in cloud mode without `SMTP_HOST`, because sign-up depends on the emailed code. Send from a domain with SPF and DKIM set up, or codes will land in spam.
- **Leave `OUTBOUND_ALLOWED_NETWORKS` empty.** Cloud mode refuses to start with it set, and outbound calls ignore it, the worker's included: every workspace's webhooks could reach those networks.
- **Link your terms.** With `CLOUD_TERMS_URL` set, a new owner must agree to it before their workspace is created. `CLOUD_PRIVACY_URL` is linked beside it. Both are recorded in the workspace's audit log. A public service should set both.
- **Ollama is yours.** Every workspace's Ollama models use the one server at `OLLAMA_BASE_URL`. A workspace sees the list of models on it only once it turns Ollama on in Providers; until then its admins type model ids.
- **Limits.** `CLOUD_MAX_WORKSPACES_PER_USER` caps how many workspaces one person owns: 3 unless set. Each client address can create 10 an hour.
- **Claim it too.** Sign-up works before anyone claims the server. Open the setup link from the log to create your own account and workspace; the link then stops working. Claiming gives no access to other people's workspaces.
- **Close sign-up** with `DISABLE_REGISTRATION=invite_only`. Existing workspaces keep working and grow by invitation.

Not built yet: billing or plan limits, an operator's view of every workspace, suspending or deleting a workspace, and deleting an account.

## Limitations

- **The built-in selfie check is not tested against presentation attacks.** It is a guided head turn checked on the server, with the same face throughout. It stops a still photo, a turn the wrong way and someone else stepping in. A video of the person, or photos of them turned each way, can pass it. New workspaces start with `autoApprove.trustBuiltInLiveness` off, so a person confirms every built-in selfie. An admin can turn it on under **Policies** after considering this limit. Existing published policies keep their setting. See [ADR 0055](decisions/0055-built-in-selfies-need-review-by-default.md).
- These always go to a reviewer:
  - identity cards read from their barcodes (South African ID cards)
  - proof of address, which is stored but not read
  - any photo the server could not read
- Document authenticity is judged from the MRZ check digits, expiry, specimen markers and image quality. Nothing inspects security features such as holograms or microprint.
- **Ongoing monitoring is not built.** A person or company is screened when their case is investigated, and not again. Importing a new sanctions list does not re-screen anyone already decided. To screen someone whose case is still waiting in the queue again, an owner or admin uses **Run checks again** on the case page ([ADR 0041](decisions/0041-run-the-checks-again.md)); for a decided case, open a new one. A create call that asks for `monitoringEnabled: true` is refused with `monitoring_unavailable` rather than accepted and ignored.
- The applicant page converts photos to JPEG in the browser when the browser can decode them, which includes HEIC in Safari. A HEIC file that reaches the server unconverted is refused with a message asking for JPEG or PNG.
