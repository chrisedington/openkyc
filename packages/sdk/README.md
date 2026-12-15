# SDK

A TypeScript client for the calls an API key can make, and a webhook check. It is not published to npm yet; inside this repository it is `@openkyc/sdk`. Outside it, [`docs/integrating.md`](../../docs/integrating.md) shows every call over plain HTTP.

```ts
import { DECLINE_REASON_COPY, OpenKYCClient, OpenKYCSdkError, verifyWebhook } from '@openkyc/sdk';

const kyc = new OpenKYCClient({ baseUrl: 'https://kyc.example.com', apiKey: process.env.OPENKYC_API_KEY! });

const created = await kyc.createCase({
  subjectType: 'person',
  person: { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO' },
  externalRef: 'acct_1001',
  returnUrl: 'https://shop.example.com/onboarding/done',
});
// Send the customer to created.applicantUrl.

const decision = await kyc.getDecision(created.id); // statuses and reason codes, no personal data
if (decision.declineReason) {
  // A sentence written for the customer, such as "Your identity document has expired."
  console.log(DECLINE_REASON_COPY[decision.declineReason].forApplicant);
}

try {
  await kyc.recordDecision(created.id, {
    outcome: 'declined',
    reason: 'Outside our risk appetite.',
    declineReason: 'ACTIVITY_NOT_ACCEPTED',
    decidedBy: 'staff_42',
  });
} catch (e) {
  if (e instanceof OpenKYCSdkError && e.code === 'same_status') {
    // Already declined: nothing to do.
  } else throw e;
}

// In your webhook handler, with the body exactly as received:
const event = verifyWebhook(rawBody, request.headers.get('x-openkyc-signature'), webhookSecret);
```

The request and response types come from `packages/core/src/api-contract.ts`, which the server also uses. `apps/web/server/sdk-contract.test.ts` runs this client against the real server.

Reviewers' actions (claiming, deciding in the console, resolving screening matches) need a signed-in person and are not in the SDK.
