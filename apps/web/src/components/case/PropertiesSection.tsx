import { useState } from 'react';
import { Link } from 'react-router';
import { ArrowUpRight, Check, Copy, Tags, X } from 'lucide-react';
import { caseProperties, type CaseProperty } from '@openkyc/core/browser';
import { useCopy, type CopyResult } from '../../lib/use-copy.ts';
import { Section } from './Section.tsx';
import type { CaseDetailPayload } from './types.ts';

/** Past this many characters a text value shows three lines and a button for the rest. */
const LONG_TEXT = 160;

// A date without a time is a calendar day, so it is shown in UTC and never slips to the day before.
const DAY = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const MOMENT = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export const propertiesOf = (data: CaseDetailPayload): CaseProperty[] =>
  caseProperties(data.case.metadata, data.subject?.externalRef);

function LinkValue({ href, host, testId }: { href: string; host: string; testId: string }) {
  const url = new URL(href);
  const rest = `${url.pathname === '/' ? '' : url.pathname}${url.search}${url.hash}`;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={href}
      data-testid={testId}
      className="inline-flex max-w-full items-center gap-1 rounded-sm text-brand underline-offset-2 hover:underline"
    >
      <span className="min-w-0 truncate">
        <span className="font-medium">{host}</span>
        {rest}
      </span>
      <ArrowUpRight size={13} aria-hidden className="shrink-0" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

function TextValue({ text, testId }: { text: string; testId: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > LONG_TEXT;
  return (
    <>
      <span className={`block whitespace-pre-wrap break-words ${long && !open ? 'line-clamp-3' : ''}`}>
        {text}
      </span>
      {long && (
        <button
          type="button"
          data-testid={`${testId}-more`}
          aria-expanded={open}
          onClick={() => setOpen((was) => !was)}
          className="mt-1 text-[12px] font-medium text-ink-700 hover:text-ink-950"
        >
          {open ? 'Show less' : 'Show all'}
        </button>
      )}
    </>
  );
}

function PropertyValue({ property }: { property: CaseProperty }) {
  const view = property.view;
  const testId = `case-property-value-${property.id}`;
  switch (view.kind) {
    case 'link':
      return <LinkValue href={view.href} host={view.host} testId={testId} />;
    case 'id':
      return (
        <code data-testid={testId} className="font-mono text-[12px] break-all text-ink-950">
          {view.text}
        </code>
      );
    case 'date':
      return (
        <time data-testid={testId} dateTime={view.iso} title={view.iso}>
          {(view.withTime ? MOMENT : DAY).format(new Date(view.iso))}
        </time>
      );
    case 'number':
      return (
        <span data-testid={testId} className="tabular-nums">
          {String(view.value)}
        </span>
      );
    case 'yes_no':
      return (
        <span data-testid={testId} className="inline-flex items-center gap-1">
          {view.value ? (
            <Check size={13} aria-hidden className="text-approved" />
          ) : (
            <X size={13} aria-hidden className="text-ink-500" />
          )}
          {view.value ? 'Yes' : 'No'}
        </span>
      );
    case 'empty':
      return (
        <span data-testid={testId} className="text-ink-500">
          Not set
        </span>
      );
    case 'text':
      return <TextValue text={view.text} testId={testId} />;
  }
}

function CopyValue({
  property,
  copied,
  onCopy,
}: {
  property: CaseProperty;
  copied: CopyResult | null;
  onCopy: (id: string, text: string) => void;
}) {
  const text = property.copy;
  if (text === null) return null;
  const state = copied?.id === property.id ? (copied.ok ? 'done' : 'failed') : 'idle';
  return (
    <button
      type="button"
      data-testid={`copy-property-${property.id}`}
      data-state={state}
      aria-label={`Copy ${property.label}`}
      title={`Copy ${property.label}`}
      onClick={() => onCopy(property.id, text)}
      className="btn-press -my-1 grid size-7 shrink-0 place-items-center rounded-md text-ink-500 transition-opacity hover:bg-ink-100 hover:text-ink-950 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 data-[state=done]:opacity-100 data-[state=failed]:opacity-100 [@media(hover:hover)]:opacity-0"
    >
      {state === 'done' ? (
        <Check size={14} aria-hidden className="text-approved" />
      ) : state === 'failed' ? (
        <X size={14} aria-hidden className="text-declined" />
      ) : (
        <Copy size={14} aria-hidden />
      )}
    </button>
  );
}

function NoProperties() {
  return (
    <div className="surface-card flex items-start gap-3 p-4" data-testid="case-properties-empty">
      <Tags size={16} aria-hidden className="mt-0.5 shrink-0 text-ink-500" />
      <div className="text-[12.5px]">
        <p className="font-medium text-ink-900">No properties on this case</p>
        <p className="mt-0.5 max-w-prose text-ink-600">
          When your system opens a case through the API, the reference and metadata it sends show here:
          account IDs, plans, links back to your own records. Nothing was sent with this one.
        </p>
        <Link
          to="/settings?tab=api_keys"
          data-testid="case-properties-api-keys"
          className="mt-2 inline-flex items-center gap-1 font-medium text-brand hover:underline"
        >
          Connect your system with an API key
        </Link>
      </div>
    </div>
  );
}

/**
 * What the business's own system sent with the case: its reference and its metadata, each value
 * shown as what it is (a link, an ID, a date) and ready to copy.
 */
export function PropertiesSection({ data }: { data: CaseDetailPayload }) {
  const properties = propertiesOf(data);
  const { copied, copy } = useCopy();
  const copiedLabel = properties.find((p) => p.id === copied?.id)?.label;

  return (
    <Section
      id="properties"
      title="Properties"
      aside={
        properties.length > 0 && (
          <span className="text-[12px] text-ink-500">Sent by your system with the case</span>
        )
      }
    >
      {properties.length === 0 ? (
        <NoProperties />
      ) : (
        <dl className="surface-card divide-y divide-border" data-testid="case-properties">
          {properties.map((property) => (
            <div
              key={property.id}
              data-testid={`case-property-${property.id}`}
              data-kind={property.view.kind}
              className="group grid gap-x-4 gap-y-0.5 px-4 py-2.5 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]"
            >
              <dt className="text-[12px] text-ink-500 sm:pt-px">{property.label}</dt>
              <dd className="flex min-w-0 items-start gap-2 text-[13px] text-ink-900">
                <div className="min-w-0 flex-1">
                  <PropertyValue property={property} />
                </div>
                <CopyValue property={property} copied={copied} onCopy={(id, text) => void copy(id, text)} />
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p className="sr-only" aria-live="polite" data-testid="case-properties-status">
        {copied && copiedLabel ? (copied.ok ? `Copied ${copiedLabel}` : `Could not copy ${copiedLabel}`) : ''}
      </p>
    </Section>
  );
}
