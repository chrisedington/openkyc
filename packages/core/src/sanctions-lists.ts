import { z } from 'zod';

/** The columns a list file names in its first row. `id` and `name` are needed; the rest are optional. */
export const SANCTIONS_CSV_COLUMNS = ['id', 'name', 'type', 'program', 'nationality', 'birth_year'] as const;
export const REQUIRED_SANCTIONS_CSV_COLUMNS = ['id', 'name'] as const satisfies ReadonlyArray<
  (typeof SANCTIONS_CSV_COLUMNS)[number]
>;

/** A list file to import under a name. Importing under a name again replaces that list. */
export const ImportSanctionsListSchema = z.object({
  sourceList: z.string().trim().min(1).max(120),
  csv: z.string().min(1).max(5_000_000),
});

/** One list the workspace screens against, as the console shows it. */
export interface SanctionsListView {
  name: string;
  people: number;
  businesses: number;
  updatedAt: string;
}

export interface SanctionsListsResponse {
  lists: SanctionsListView[];
  /** What screening checks names against: these lists, or OpenSanctions once a workspace turns it on. */
  screenedWith: 'lists' | 'opensanctions';
}

export interface SanctionsImportResponse {
  imported: number;
  replaced: number;
  /** Line numbers, counting the header as 1, of rows left out for having no id or no name. */
  skippedRows: number[];
}
