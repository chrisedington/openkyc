import { AlertTriangle, Check, CheckCircle2, MinusCircle, ScanFace, X, XCircle } from 'lucide-react';
import {
  DocumentFindingsSchema,
  FaceFindingsSchema,
  type DocumentFindings,
  type FaceFindings,
  type MrzProfileField,
} from '@openkyc/core/browser';
import { CheckHeading } from './CheckStatus.tsx';
import { RecordCheckCard } from './RecordCheckCard.tsx';
import { ApplicationCard } from './DataView.tsx';
import { EvidenceDownload, EvidencePhoto, isImage } from './EvidenceFile.tsx';
import { Section } from './Section.tsx';
import { isClosed, type CaseDetailPayload, type EvidenceRow } from './types.ts';

const FIELD_LABELS: Record<MrzProfileField, string> = {
  fullName: 'Name',
  dateOfBirth: 'Date of birth',
  nationality: 'Nationality',
  idCountry: 'Issuing country',
  idNumber: 'ID number',
};

const photoCaption = (ev: EvidenceRow) => ev.title.replace(/^Identity document · /, 'Document · ');

function ComparisonTable({ findings }: { findings: DocumentFindings }) {
  if (findings.comparisons.length === 0) {
    return (
      <p className="rounded-lg bg-ink-50 px-3 py-2.5 text-[12.5px] text-ink-500">
        Nothing on the document could be compared with the application.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full text-left text-[12.5px]" data-testid="document-comparison">
        <thead className="bg-ink-50/70 text-[11px] text-ink-500">
          <tr>
            <th className="px-3 py-2 font-medium">Field</th>
            <th className="px-3 py-2 font-medium">In the application</th>
            <th className="px-3 py-2 font-medium">On the document</th>
            <th className="w-10 px-3 py-2">
              <span className="sr-only">Matches</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {findings.comparisons.map((row) => (
            <tr key={row.field} className={row.matches ? '' : 'bg-declined-soft/40'}>
              <td className="px-3 py-2 whitespace-nowrap text-ink-500">{FIELD_LABELS[row.field]}</td>
              <td className="px-3 py-2 font-medium break-words text-ink-900">{row.inApplication}</td>
              <td className="px-3 py-2 font-mono text-[12px] break-words text-ink-900">{row.onDocument}</td>
              <td className="px-3 py-2">
                {row.matches ? (
                  <Check size={15} className="text-approved" aria-label="Matches" />
                ) : (
                  <X size={15} className="text-declined" aria-label="Differs" />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const SEX: Record<string, string> = {
  f: 'Female',
  female: 'Female',
  m: 'Male',
  male: 'Male',
  x: 'Unspecified',
};
const sexLabel = (value: string | null | undefined) => (value ? (SEX[value.toLowerCase()] ?? value) : null);

/** Everything read from the document, whether or not the application gave it to compare. */
function DocumentFacts({ findings }: { findings: DocumentFindings }) {
  const { mrz, za } = findings;
  const facts: Array<[string, string, boolean?]> = [];
  const add = (label: string, value: string | null | undefined, bad = false) => {
    if (value) facts.push([label, value, bad]);
  };
  if (findings.source === 'za_id_barcode') {
    add('Read from', 'ID card barcode');
    add('ID number', findings.idNumber, za ? !za.valid : false);
    add('Date of birth', za?.dateOfBirth);
    add('Sex', sexLabel(za?.sex));
    add(
      'Citizenship',
      za?.citizenship === 'permanent_resident' ? 'Permanent resident' : za?.citizenship ? 'Citizen' : null,
    );
  } else if (mrz) {
    add('Read from', `Machine-readable zone${mrz.format ? ` (${mrz.format})` : ''}`);
    add('Name', [mrz.firstName, mrz.lastName].filter(Boolean).join(' '));
    add('Date of birth', mrz.birthDate);
    add('Sex', sexLabel(mrz.sex));
    add('Nationality', mrz.nationality);
    add('Document number', mrz.documentNumber);
    add('Issued by', mrz.issuingState);
    add('Expires', mrz.expirationDate, mrz.isExpired ?? false);
    if (mrz.checkDigitsValid !== undefined && mrz.checkDigitsValid !== null) {
      add('Check digits', mrz.checkDigitsValid ? 'Valid' : 'Do not add up', !mrz.checkDigitsValid);
    }
    if (mrz.isSpecimen) add('Specimen', 'Yes, a sample document', true);
  }
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3" data-testid="document-facts">
      {facts.map(([label, value, bad]) => (
        <div key={label} className="min-w-0">
          <dt className="text-[11px] text-ink-500">{label}</dt>
          <dd
            className={`flex items-center gap-1 font-medium ${bad ? 'text-declined' : 'text-ink-900'}`}
            title={value}
          >
            {bad && <AlertTriangle size={12} className="shrink-0" aria-label="Problem:" />}
            <span className="min-w-0 break-words sm:truncate">{value}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

const pct = (v: number) => `${Math.max(0, Math.min(1, v)) * 100}%`;

/** Where the face similarity sits against the policy's two thresholds. */
function SimilarityMeter({ match }: { match: FaceFindings['match'] }) {
  if (match.similarity === null) {
    return <p className="text-[12.5px] text-ink-500">{match.detail}</p>;
  }
  const verdict =
    match.similarity < match.threshold
      ? { label: 'Different people', tone: 'text-declined', Icon: XCircle }
      : match.similarity < match.reviewBelow
        ? { label: 'Uncertain', tone: 'text-review', Icon: AlertTriangle }
        : { label: 'Same person', tone: 'text-approved', Icon: CheckCircle2 };
  return (
    <div data-testid="face-similarity">
      <div className="flex items-baseline justify-between">
        <span className={`flex items-center gap-1 font-medium ${verdict.tone}`}>
          <verdict.Icon size={13} aria-hidden />
          {verdict.label}
        </span>
        <span className="font-mono text-[12px] text-ink-500 tabular">
          similarity {match.similarity.toFixed(2)}
        </span>
      </div>
      <div className="relative mt-2 h-2 overflow-hidden rounded-full bg-ink-100" aria-hidden>
        <div className="absolute inset-y-0 left-0 bg-declined/25" style={{ width: pct(match.threshold) }} />
        <div
          className="absolute inset-y-0 bg-review/25"
          style={{ left: pct(match.threshold), width: pct(match.reviewBelow - match.threshold) }}
        />
        <div className="absolute inset-y-0 right-0 bg-approved/25" style={{ left: pct(match.reviewBelow) }} />
        <div
          className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-ink-950 shadow"
          style={{ left: pct(match.similarity) }}
        />
      </div>
      <p className="mt-1.5 text-[11.5px] text-ink-500 tabular">
        Below {match.threshold.toFixed(2)} different people · below {match.reviewBelow.toFixed(2)} a person
        compares
      </p>
      {!match.portraitOnMrzImage && (
        <p className="mt-2 text-[12.5px] text-review">
          The portrait compared is not on the photo whose details were verified.
        </p>
      )}
    </div>
  );
}

/** The identity files and checks a case holds, for the page to decide whether to show the section. */
export function identityContent(data: CaseDetailPayload) {
  const byKind = (kind: string) => data.evidence.filter((e) => e.kind === kind && e.hasFile);
  const content = {
    documents: byKind('document'),
    selfies: byKind('selfie'),
    addressFiles: byKind('proof_of_address'),
    documentCheck: data.checks.find((c) => c.kind === 'id_document'),
    faceCheck: data.checks.find((c) => c.kind === 'liveness_face'),
    addressCheck: data.checks.find((c) => c.kind === 'proof_of_address'),
    recordCheck: data.checks.find((c) => c.kind === 'identity_records'),
  };
  const empty =
    content.documents.length + content.selfies.length + content.addressFiles.length === 0 &&
    !content.documentCheck &&
    !content.faceCheck &&
    !content.addressCheck &&
    !content.recordCheck;
  return { ...content, empty };
}

/** The person's documents and face, with what was read from them beside the photos. */
export function IdentitySection({ caseId, data }: { caseId: string; data: CaseDetailPayload }) {
  const { documents, selfies, addressFiles, documentCheck, faceCheck, addressCheck, recordCheck, empty } =
    identityContent(data);
  const documentFindings = documentCheck ? DocumentFindingsSchema.safeParse(documentCheck.data) : null;
  const faceFindings = faceCheck ? FaceFindingsSchema.safeParse(faceCheck.data) : null;
  const closed = isClosed(data.case.state);
  const erased = Boolean(data.case.dataRemovedAt);

  return (
    <Section id="identity" title="Identity">
      {data.case.subjectType === 'person' && !erased && (
        <div className="mb-4">
          <ApplicationCard title="What the applicant gave" profile={data.subject?.profile ?? {}} />
        </div>
      )}
      {empty ? (
        <div className="surface-card flex items-center gap-3 p-5 text-ink-500" data-testid="identity-empty">
          <ScanFace size={20} className="shrink-0 text-ink-500" aria-hidden />
          <p>
            {erased
              ? 'The photos and what was read from them were removed.'
              : closed
                ? 'No document or selfie was sent before the case closed.'
                : 'The applicant has not sent a document or selfie yet. They appear here once they do.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {(documents.length > 0 || documentCheck) && (
            <div className="surface-card p-5" data-testid="identity-document">
              <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
                <div className="grid grid-cols-2 gap-3 self-start">
                  {documents.map((ev) => (
                    <div key={ev.id} className={documents.length === 1 ? 'col-span-2' : ''}>
                      <EvidencePhoto caseId={caseId} evidence={ev} caption={photoCaption(ev)} />
                    </div>
                  ))}
                  {documents.length === 0 && (
                    <p className="col-span-2 rounded-lg bg-ink-50 p-3 text-[12.5px] text-ink-500">
                      No document photo is stored for this case.
                    </p>
                  )}
                </div>
                <div className="min-w-0 space-y-4">
                  {documentCheck && <CheckHeading check={documentCheck} />}
                  {documentFindings?.success && (
                    <>
                      <DocumentFacts findings={documentFindings.data} />
                      <ComparisonTable findings={documentFindings.data} />
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {(selfies.length > 0 || faceCheck) && (
            <div className="surface-card p-5" data-testid="identity-face">
              <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
                <div className="grid grid-cols-3 gap-3 self-start">
                  {selfies.map((ev) => (
                    <EvidencePhoto
                      key={ev.id}
                      caseId={caseId}
                      evidence={ev}
                      caption={ev.title.replace(/^Liveness selfie · /, '')}
                      tall
                    />
                  ))}
                  {selfies.length === 0 && (
                    <p className="col-span-3 rounded-lg bg-ink-50 p-3 text-[12.5px] text-ink-500">
                      No selfie is stored for this case.
                    </p>
                  )}
                </div>
                <div className="min-w-0 space-y-4">
                  {faceCheck && <CheckHeading check={faceCheck} />}
                  {faceFindings?.success && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="rounded-xl bg-ink-50/70 p-3.5">
                        <p className="text-[11px] text-ink-500">Liveness</p>
                        <p
                          className={`mt-0.5 flex items-center gap-1 font-medium ${
                            faceFindings.data.liveness.status === 'passed'
                              ? 'text-approved'
                              : faceFindings.data.liveness.status === 'failed'
                                ? 'text-declined'
                                : 'text-review'
                          }`}
                        >
                          {faceFindings.data.liveness.status === 'passed' ? (
                            <CheckCircle2 size={13} aria-hidden />
                          ) : faceFindings.data.liveness.status === 'failed' ? (
                            <XCircle size={13} aria-hidden />
                          ) : (
                            <MinusCircle size={13} aria-hidden />
                          )}
                          {faceFindings.data.liveness.status === 'passed'
                            ? 'A live person'
                            : faceFindings.data.liveness.status === 'failed'
                              ? 'Failed'
                              : 'Did not run'}
                        </p>
                        <p className="mt-1 text-[12px] text-ink-500">{faceFindings.data.liveness.detail}</p>
                      </div>
                      <div className="rounded-xl bg-ink-50/70 p-3.5">
                        <p className="mb-1 text-[11px] text-ink-500">Face against the document</p>
                        <SimilarityMeter match={faceFindings.data.match} />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {(addressFiles.length > 0 || addressCheck) && (
            <div className="surface-card p-5" data-testid="identity-address">
              <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
                <div className="grid grid-cols-2 gap-3 self-start">
                  {addressFiles.map((ev) =>
                    isImage(ev) ? (
                      <EvidencePhoto key={ev.id} caseId={caseId} evidence={ev} caption={ev.title} />
                    ) : (
                      <div key={ev.id} className="col-span-2">
                        <EvidenceDownload caseId={caseId} evidence={ev} />
                      </div>
                    ),
                  )}
                  {addressFiles.length === 0 && (
                    <p className="col-span-2 rounded-lg bg-ink-50 p-3 text-[12.5px] text-ink-500">
                      No proof of address is stored for this case.
                    </p>
                  )}
                </div>
                {addressCheck && <CheckHeading check={addressCheck} />}
              </div>
            </div>
          )}

          {recordCheck && <RecordCheckCard check={recordCheck} />}
        </div>
      )}
    </Section>
  );
}
