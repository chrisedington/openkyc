import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Building2, CheckCircle2, RotateCw, UserRound } from 'lucide-react';
import {
  ADMIN_ROLES,
  type EraseSubjectResponse,
  type SubjectListItem,
  type SubjectType,
} from '@openkyc/core/browser';
import type { MePayload } from '../components/AppShell.tsx';
import { EraseSubjectForm } from '../components/EraseSubject.tsx';
import { apiFetch } from '../lib/api.ts';
import { plural } from '../lib/text.ts';

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; rows: SubjectListItem[] };

const COPY = {
  person: { title: 'People', noun: 'people', one: 'person', Icon: UserRound },
  business: { title: 'Businesses', noun: 'businesses', one: 'business', Icon: Building2 },
} as const;

const isAdminRole = (role: string) => (ADMIN_ROLES as readonly string[]).includes(role);

const fetchSubjects = (kind: SubjectType): Promise<Load> =>
  apiFetch<{ subjects: SubjectListItem[] }>(`/api/v1/subjects?kind=${kind}`).then(
    (res): Load => ({ status: 'ready', rows: res.subjects }),
    (): Load => ({ status: 'error' }),
  );

export function SubjectsDirectoryPage({ kind, me }: { kind: SubjectType; me: MePayload }) {
  const copy = COPY[kind];
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [erasingId, setErasingId] = useState<string | null>(null);
  const [lastErased, setLastErased] = useState<(EraseSubjectResponse & { name: string }) | null>(null);
  const [identityConfirmed, setIdentityConfirmed] = useState(me.security.stepUpActive);
  const canErase = isAdminRole(me.user.role);
  const hasPassword = me.security.methods.some((m) => m.providerId === 'credential');

  const refresh = () => void fetchSubjects(kind).then(setLoad);

  // The page is keyed by kind, so switching between people and businesses starts it afresh.
  useEffect(() => {
    let active = true;
    void fetchSubjects(kind).then((next) => active && setLoad(next));
    return () => {
      active = false;
    };
  }, [kind]);

  const columns = canErase ? 5 : 4;

  return (
    <div className="p-4 sm:p-6" data-testid={`directory-${kind}`}>
      <h1 className="text-[20px] font-semibold tracking-tight text-ink-950">{copy.title}</h1>
      <p className="mt-0.5 text-[13px] text-ink-500">
        Everyone a case has been opened for in this workspace, newest first.
      </p>

      {lastErased && (
        <div
          className="fade-in mt-4 flex items-center gap-2 rounded-xl bg-approved-soft px-4 py-2.5 text-[13px] text-approved"
          role="status"
          data-testid="erase-success"
        >
          <CheckCircle2 size={15} className="shrink-0" />
          <span>
            Erased {lastErased.name}’s data from {plural(lastErased.caseCount, 'case', 'cases')}
            {lastErased.fileCount > 0 && `, including ${plural(lastErased.fileCount, 'file', 'files')}`}. The
            audit log records it.
          </span>
        </div>
      )}

      <div className="surface-card mt-5 overflow-x-auto">
        {load.status === 'loading' && (
          <div className="divide-y divide-border" aria-busy="true" data-testid="directory-loading">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3.5">
                <div className="h-3.5 w-40 animate-pulse rounded bg-ink-100" />
                <div className="h-3.5 w-16 animate-pulse rounded bg-ink-100" />
                <div className="ml-auto h-3.5 w-20 animate-pulse rounded bg-ink-100" />
              </div>
            ))}
          </div>
        )}

        {load.status === 'error' && (
          <div className="flex flex-col items-center gap-3 p-10 text-center" data-testid="directory-error">
            <p className="text-ink-600">The {copy.noun} could not be loaded.</p>
            <button
              type="button"
              onClick={() => {
                setLoad({ status: 'loading' });
                refresh();
              }}
              data-testid="directory-retry"
              className="btn-press inline-flex items-center gap-1.5 rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-medium text-white"
            >
              <RotateCw size={13} /> Try again
            </button>
          </div>
        )}

        {load.status === 'ready' && load.rows.length === 0 && (
          <div
            className="flex flex-col items-center gap-2 px-6 py-12 text-center"
            data-testid="directory-empty"
          >
            <copy.Icon size={22} className="text-ink-300" />
            <p className="font-medium text-ink-950">No {copy.noun} yet</p>
            <p className="max-w-sm text-[13px] text-ink-500">
              A {copy.one} appears here when a case is opened for them, from the API or from Cases.
            </p>
            <Link
              to="/cases"
              data-testid="directory-go-to-cases"
              className="btn-press mt-2 rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-medium text-white"
            >
              Go to cases
            </Link>
          </div>
        )}

        {load.status === 'ready' && load.rows.length > 0 && (
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-border bg-ink-50/60 font-mono text-[10.5px] text-ink-400 uppercase">
                <th className="px-4 py-2.5">Name</th>
                <th className="hidden px-4 py-2.5 sm:table-cell">
                  {kind === 'business' ? 'Registration' : 'Jurisdiction'}
                </th>
                <th className="px-4 py-2.5">Cases</th>
                <th className="hidden px-4 py-2.5 text-right sm:table-cell">Created</th>
                {canErase && (
                  <th className="px-4 py-2.5">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {load.rows.map((s) => (
                <Fragment key={s.id}>
                  <tr className="hover:bg-ink-50/60" data-testid={`subject-row-${s.id}`}>
                    <td className="px-4 py-3">
                      <span className="flex items-center gap-2.5">
                        <copy.Icon size={15} className="shrink-0 text-ink-400" />
                        {s.erasedAt ? (
                          <span className="text-ink-400 italic" data-testid="subject-erased">
                            Erased {new Date(s.erasedAt).toLocaleDateString()}
                          </span>
                        ) : (
                          <span className="font-medium text-ink-950">{s.displayName}</span>
                        )}
                      </span>
                    </td>
                    <td className="hidden px-4 py-3 font-mono text-[12px] text-ink-600 sm:table-cell">
                      {(kind === 'business' ? (s.registrationNumber ?? s.lei) : s.jurisdiction) ?? '—'}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-ink-700 tabular">
                      {s.openCaseCount === 0 ? (
                        s.caseCount
                      ) : (
                        <>
                          {s.openCaseCount < s.caseCount && `${s.caseCount} · `}
                          <span className="text-review">{s.openCaseCount} open</span>
                        </>
                      )}
                    </td>
                    <td className="hidden px-4 py-3 text-right font-mono text-[11.5px] text-ink-400 tabular sm:table-cell">
                      {new Date(s.createdAt).toLocaleDateString()}
                    </td>
                    {canErase && (
                      <td className="px-4 py-3 text-right">
                        {!s.erasedAt && erasingId !== s.id && (
                          <button
                            type="button"
                            onClick={() => setErasingId(s.id)}
                            data-testid={`erase-subject-${s.id}`}
                            className="btn-press rounded-lg px-2.5 py-1 text-[12px] font-medium whitespace-nowrap text-ink-500 hover:bg-declined-soft hover:text-declined"
                          >
                            Erase data
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                  {erasingId === s.id && (
                    <tr>
                      <td colSpan={columns} className="bg-declined-soft/40 px-4 py-4">
                        <EraseSubjectForm
                          subject={s}
                          identityConfirmed={identityConfirmed}
                          hasPassword={hasPassword}
                          onIdentityChange={setIdentityConfirmed}
                          onCancel={() => setErasingId(null)}
                          onErased={(result) => {
                            setErasingId(null);
                            setLastErased({ ...result, name: s.displayName });
                            refresh();
                          }}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
