import { countryCode } from '@openkyc/core/browser';
import { useState } from 'react';
import { apiFetch } from '../../lib/api.ts';
import { flowClosed, problemText } from './flow.ts';

export const COMPANY_FIELDS = [
  'legalName',
  'registrationNumber',
  'jurisdiction',
  'website',
  'declaredActivity',
] as const;
export type CompanyField = (typeof COMPANY_FIELDS)[number];

export interface RegistrySuggestion {
  legalName: string;
  status: string;
  owners: Array<{ name: string; ownershipPercent?: number; kind: string }>;
}

export type RegistryLookup =
  | { state: 'idle' | 'busy' | 'none' }
  | { state: 'found'; company: RegistrySuggestion }
  | { state: 'failed'; message: string };

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/** A web address as the server takes it: people type "example.com", which it would refuse. */
function fullWebAddress(raw: string): string | null {
  const typed = raw.trim();
  try {
    const url = new URL(HAS_SCHEME.test(typed) ? typed : `https://${typed}`);
    return url.hostname.includes('.') ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * The company's details as the form shows them. The server keeps the first value it is given for
 * each: one the business sent, or one saved from this form, is never replaced. So a detail the
 * case already holds is locked here and shown as saved, rather than taking edits it would drop.
 */
export function useCompany(token: string, profile: Record<string, unknown> | null, onClosed: () => void) {
  const [typed, setTyped] = useState<Partial<Record<CompanyField, string>>>({});
  const [lookup, setLookup] = useState<RegistryLookup>({ state: 'idle' });

  const saved = (key: CompanyField): string => {
    const value = profile?.[key];
    if (typeof value !== 'string') return '';
    return key === 'jurisdiction' ? (countryCode(value) ?? value) : value;
  };
  const locked = (key: CompanyField) => saved(key) !== '';
  const value = (key: CompanyField) => (locked(key) ? saved(key) : (typed[key] ?? ''));

  const set = (key: CompanyField, next: string) => {
    setTyped((current) => ({ ...current, [key]: next }));
    // What the registry said was about the company named before.
    if (key === 'registrationNumber' || key === 'jurisdiction') setLookup({ state: 'idle' });
  };

  const websiteProblem =
    !locked('website') && value('website').trim() !== '' && fullWebAddress(value('website')) === null
      ? 'Enter a web address, such as example.com.'
      : undefined;

  /** What this form has that the case does not hold yet. */
  const unsaved = (): Partial<Record<CompanyField, string>> =>
    Object.fromEntries(
      COMPANY_FIELDS.filter((key) => !locked(key) && value(key).trim() !== '').map((key) => [
        key,
        key === 'website' ? (fullWebAddress(value(key)) ?? value(key).trim()) : value(key).trim(),
      ]),
    );

  /**
   * Saves what is new, and says what the case now holds because of it. `kept` lists what the case
   * already held and kept its own value for, such as a detail saved from another device meanwhile.
   */
  const save = async (): Promise<{ saved: Partial<Record<CompanyField, string>>; kept: boolean }> => {
    const body = unsaved();
    if (Object.keys(body).length === 0) return { saved: {}, kept: false };
    const res = await apiFetch<{ ignored: string[] }>(`/api/applicant/${token}/profile`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    const taken = Object.fromEntries(Object.entries(body).filter(([key]) => !res.ignored.includes(key)));
    return { saved: taken, kept: Object.keys(taken).length < Object.keys(body).length };
  };

  const canLookUp =
    value('jurisdiction') !== '' &&
    (value('registrationNumber').trim() !== '' || value('legalName').trim() !== '');

  const lookUp = async () => {
    if (lookup.state === 'busy') return;
    if (!canLookUp) {
      setLookup({
        state: 'failed',
        message: 'Choose the country and enter the company’s number or name first.',
      });
      return;
    }
    setLookup({ state: 'busy' });
    try {
      const res = await apiFetch<{ found: boolean; company: RegistrySuggestion | null }>(
        `/api/applicant/${token}/registry-lookup`,
        {
          method: 'POST',
          body: JSON.stringify({
            jurisdiction: value('jurisdiction'),
            registrationNumber: value('registrationNumber').trim() || undefined,
            legalName: value('legalName').trim() || undefined,
          }),
        },
      );
      const company = res.found ? res.company : null;
      if (!company) {
        setLookup({ state: 'none' });
        return;
      }
      setLookup({ state: 'found', company });
      if (!locked('legalName')) setTyped((current) => ({ ...current, legalName: company.legalName }));
    } catch (error) {
      if (flowClosed(error)) onClosed();
      setLookup({ state: 'failed', message: problemText(error) });
    }
  };

  return {
    value,
    locked,
    set,
    save,
    lookup,
    lookUp,
    websiteProblem,
    anyLocked: COMPANY_FIELDS.some(locked),
    anyOpen: COMPANY_FIELDS.some((key) => !locked(key)),
  };
}

export type Company = ReturnType<typeof useCompany>;
