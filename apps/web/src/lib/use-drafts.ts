import { useState } from 'react';

/** What is published under each slug: the newest version's definition. */
interface PublishedRow<D> {
  slug: string;
  definition: D;
}

interface DraftOptions<D> {
  /**
   * The part of a definition that counts as a change, for telling a draft from what is published:
   * a rule switched on and off again, or a setting that only says how the editor is laid out, is
   * not one. Without it, the whole definition is compared.
   */
  comparable?: (definition: D) => unknown;
}

interface DraftActions<D> {
  select: (slug: string) => void;
  edit: (next: D) => void;
  /** Drops the edits to the item on screen. They are kept for a moment, so the person can take it back. */
  discard: () => void;
  /** The edits Discard just dropped, and whose they were; null once restored, forgotten or edited over. */
  discarded: { slug: string; draft: D } | null;
  undoDiscard: () => void;
  forgetDiscarded: () => void;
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
  options?: DraftOptions<D>,
): Drafts<D>;
export function useDrafts<D extends { slug: string }>(
  rows: ReadonlyArray<PublishedRow<D>>,
  starter?: undefined,
  options?: DraftOptions<D>,
): MaybeDrafts<D>;
export function useDrafts<D extends { slug: string }>(
  rows: ReadonlyArray<PublishedRow<D>>,
  starter?: D,
  options?: DraftOptions<D>,
): MaybeDrafts<D> {
  const [chosen, setChosen] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, D>>>({});
  const [discarded, setDiscarded] = useState<{ slug: string; draft: D } | null>(null);

  const comparable = options?.comparable ?? ((definition: D): unknown => definition);
  const slug = chosen ?? rows[0]?.slug ?? starter?.slug;
  const publishedOf = (s: string): D | undefined =>
    rows.find((r) => r.slug === s)?.definition ?? (s === starter?.slug ? starter : undefined);
  const without = (s: string) =>
    setDrafts((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== s)));
  const changed = (s: string): boolean => {
    const draft = drafts[s];
    const published = publishedOf(s);
    if (draft === undefined) return false;
    if (published === undefined) return true;
    return JSON.stringify(comparable(draft)) !== JSON.stringify(comparable(published));
  };

  return {
    current: slug === undefined ? undefined : (drafts[slug] ?? publishedOf(slug) ?? starter),
    slug,
    select: setChosen,
    edit: (next: D) => {
      if (slug === undefined) return;
      setDrafts((all) => ({ ...all, [slug]: next }));
      // Edits made after a discard are the ones to keep: Undo would put the old ones over them.
      setDiscarded((was) => (was?.slug === slug ? null : was));
    },
    discard: () => {
      if (slug === undefined) return;
      const draft = drafts[slug];
      if (draft !== undefined) setDiscarded({ slug, draft });
      without(slug);
    },
    discarded,
    undoDiscard: () => {
      if (!discarded) return;
      setDrafts((all) => ({ ...all, [discarded.slug]: discarded.draft }));
      setChosen(discarded.slug);
      setDiscarded(null);
    },
    forgetDiscarded: () => setDiscarded(null),
    published: (s: string) => {
      without(s);
      setChosen(s);
      setDiscarded((was) => (was?.slug === s ? null : was));
    },
    changed,
    unpublished: Object.entries(drafts).flatMap(([s, draft]) => (changed(s) ? [draft] : [])),
  };
}
