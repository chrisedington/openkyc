/** What publishing a new version of a flow, questionnaire or policy does, said the same way for each. */
export const publishedMessage = (slug: string, version: number) =>
  `Published ${slug} v${version}. New cases use it; open cases keep the version they started with.`;
