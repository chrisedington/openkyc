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
