import { useState } from 'react';

/** What is published under each slug: the newest version's definition. */
interface PublishedRow<D> {
  slug: string;
  definition: D;
}

const sameDefinition = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

interface DraftActions<D> {
  select: (slug: string) => void;
  edit: (next: D) => void;
  discard: () => void;
  /** After publishing: the published version is the one to show, and the draft is done. */
  published: (slug: string) => void;
  /** The slug has edits that differ from what is published. */
  changed: (slug: string) => boolean;
  /** Every draft whose edits differ from what is published: what leaving the page would lose. */
  unpublished: D[];
}

/** With a starter there is always a definition to edit: its draft, or else what is published. */
type Drafts<D> = DraftActions<D> & { current: D; slug: string };
/** Without one, there is nothing to edit until the list has a row. */
type MaybeDrafts<D> = DraftActions<D> & { current: D | undefined; slug: string | undefined };

/**
 * Unpublished edits to a list of published definitions, one draft per slug, kept while the person
 * moves between them. A draft goes when its slug is published or its changes are discarded. With a
 * starter, the starter is shown until the list loads and when it is empty; without one, nothing is.
 */
export function useDrafts<D extends { slug: string }>(
  rows: ReadonlyArray<PublishedRow<D>>,
  starter: D,
): Drafts<D>;
export function useDrafts<D extends { slug: string }>(rows: ReadonlyArray<PublishedRow<D>>): MaybeDrafts<D>;
export function useDrafts<D extends { slug: string }>(
  rows: ReadonlyArray<PublishedRow<D>>,
  starter?: D,
): MaybeDrafts<D> {
  const [chosen, setChosen] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, D>>>({});

  const slug = chosen ?? rows[0]?.slug ?? starter?.slug;
  const publishedOf = (s: string): D | undefined =>
    rows.find((r) => r.slug === s)?.definition ?? (s === starter?.slug ? starter : undefined);
  const without = (s: string) =>
    setDrafts((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== s)));
  const changed = (s: string): boolean => {
    const draft = drafts[s];
    return draft !== undefined && !sameDefinition(draft, publishedOf(s));
  };

  return {
    current: slug === undefined ? undefined : (drafts[slug] ?? publishedOf(slug) ?? starter),
    slug,
    select: setChosen,
    edit: (next: D) => {
      if (slug !== undefined) setDrafts((all) => ({ ...all, [slug]: next }));
    },
    discard: () => {
      if (slug !== undefined) without(slug);
    },
    published: (s: string) => {
      without(s);
      setChosen(s);
    },
    changed,
    unpublished: Object.entries(drafts).flatMap(([s, draft]) => (changed(s) ? [draft] : [])),
  };
}
