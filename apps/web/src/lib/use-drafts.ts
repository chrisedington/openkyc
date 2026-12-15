import { useState } from 'react';

/** What is published under each slug: the newest version's definition. */
interface PublishedRow<D> {
  slug: string;
  definition: D;
}

const sameDefinition = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Unpublished edits to a list of published definitions, one draft per slug, kept while the person
 * moves between them. A draft goes when its slug is published or its changes are discarded. Until
 * the list loads, and when it is empty, the starter definition is the one shown.
 */
export function useDrafts<D extends { slug: string }>(rows: ReadonlyArray<PublishedRow<D>>, starter: D) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, D>>>({});

  const slug = chosen ?? rows[0]?.slug ?? starter.slug;
  const publishedOf = (s: string): D | undefined =>
    rows.find((r) => r.slug === s)?.definition ?? (s === starter.slug ? starter : undefined);
  const without = (s: string) =>
    setDrafts((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== s)));
  const changed = (s: string): boolean => {
    const draft = drafts[s];
    return draft !== undefined && !sameDefinition(draft, publishedOf(s));
  };

  return {
    /** The definition being edited: its draft, or else what is published. */
    current: drafts[slug] ?? publishedOf(slug) ?? starter,
    slug,
    select: setChosen,
    edit: (next: D) => setDrafts((all) => ({ ...all, [slug]: next })),
    discard: () => without(slug),
    /** After publishing: the published version is the one to show, and the draft is done. */
    published: (s: string) => {
      without(s);
      setChosen(s);
    },
    /** The slug has edits that differ from what is published. */
    changed,
    /** Every draft whose edits differ from what is published: what leaving the page would lose. */
    unpublished: Object.entries(drafts).flatMap(([s, draft]) => (changed(s) ? [draft] : [])),
  };
}
