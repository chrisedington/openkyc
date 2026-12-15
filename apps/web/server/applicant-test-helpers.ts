/**
 * Agrees to the notice an applicant link shows, as the person would: reads the flow, then sends
 * back the hash of the notice it showed. The hosted flow takes nothing before this.
 */
export async function agreeToNotice(
  request: (path: string, init?: RequestInit) => Response | Promise<Response>,
  token: string,
): Promise<Response> {
  const flow = (await (await request(`/api/applicant/${token}`)).json()) as {
    consent: { noticeSha256: string };
  };
  return request(`/api/applicant/${token}/consent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ noticeSha256: flow.consent.noticeSha256 }),
  });
}
