/** What the cases page says for each queue, and when the queue is empty. */
export const QUEUES: Record<
  string,
  { title: string; about: string; emptyTitle: string; emptyAbout: string }
> = {
  needs_review: {
    title: 'Needs review',
    about: 'Checks have finished on these cases. Each waits for a person to decide.',
    emptyTitle: 'Nothing needs review',
    emptyAbout:
      'A case lands here when its checks finish and a person has to decide. New verifications wait on the applicant first.',
  },
  assigned: {
    title: 'Assigned to me',
    about: 'Cases you have started deciding.',
    emptyTitle: 'Nothing is assigned to you',
    emptyAbout: 'A case becomes yours when you start a decision or a request for information on it.',
  },
  waiting: {
    title: 'Waiting on applicant',
    about: 'The applicant has not finished the hosted flow, or is redoing a step you asked for.',
    emptyTitle: 'No one to wait on',
    emptyAbout: 'Cases wait here while the applicant finishes the hosted flow or redoes a step.',
  },
  high_risk: {
    title: 'High risk',
    about: 'Open cases the checks scored high risk, whatever stage they are at.',
    emptyTitle: 'No open high-risk cases',
    emptyAbout: 'A case shows here while it is open, if its checks scored it high risk.',
  },
};

/** The cases page with no queue chosen. */
export const ALL = {
  title: 'Verification cases',
  about: 'Every case in this workspace, the most recently changed first.',
  emptyTitle: 'No verifications yet',
  emptyAbout: 'Start a KYC or KYB verification to get a link for the applicant.',
};

/**
 * What the cases page says when a search or a filter leaves nothing to show: which of them did it,
 * and a button that names what it clears.
 */
export function filteredEmptyCopy(by: {
  search: string;
  type: '' | 'person' | 'business';
  oneSubject: boolean;
  /** The queue's title, when one is chosen. */
  queue?: string;
}): { title: string; about: string; clear: string } {
  const kind = by.type === 'person' ? 'KYC ' : by.type === 'business' ? 'KYB ' : '';
  const where = by.queue ? ` in “${by.queue}”` : '';
  if (by.search) {
    const also = [
      kind && `only ${kind}cases are shown`,
      by.oneSubject && 'only one person’s or business’s cases are shown',
    ].filter(Boolean);
    return {
      title: `No cases match “${by.search}”${where}`,
      about: `Search looks at names, case references, company numbers and countries.${
        also.length > 0 ? ` Here, ${also.join(' and ')}.` : ''
      }`,
      clear: also.length > 0 ? 'Clear the search and filters' : 'Clear the search',
    };
  }
  if (by.oneSubject) {
    return {
      title: `No ${kind}cases for this person or business${where}`,
      about: 'Any other cases of theirs are outside what is shown here.',
      clear: 'Clear the filters',
    };
  }
  return {
    title: `No ${kind}cases${where}`,
    about: `Only verifications of ${by.type === 'person' ? 'people' : 'businesses'} are shown.`,
    clear: 'Show KYC and KYB',
  };
}
