import { BookOpen, CreditCard } from 'lucide-react';
import { useState } from 'react';
import { DocumentCapture } from './DocumentCapture.tsx';
import { LivenessCapture, type LivenessProgress } from './LivenessCapture.tsx';

export interface UploadCounts {
  id_front: number;
  id_back: number;
  proof_of_address: number;
  corporate_document: number;
}

type DocumentType = 'passport' | 'id_card';

/** Line drawings of the side to photograph; the highlighted part is what the server reads. */
function PassportArt() {
  return (
    <svg width="96" height="64" viewBox="0 0 96 64" fill="none" aria-hidden>
      <rect
        x="1"
        y="1"
        width="94"
        height="62"
        rx="6"
        className="fill-white stroke-ink-300"
        strokeWidth="1.5"
      />
      <rect x="9" y="10" width="22" height="28" rx="3" className="fill-ink-100" />
      <rect x="38" y="12" width="40" height="4" rx="2" className="fill-ink-200" />
      <rect x="38" y="21" width="30" height="4" rx="2" className="fill-ink-200" />
      <rect x="38" y="30" width="34" height="4" rx="2" className="fill-ink-200" />
      <rect
        x="7"
        y="44"
        width="82"
        height="13"
        rx="3"
        className="fill-brand-soft stroke-brand"
        strokeDasharray="3 2"
      />
    </svg>
  );
}

function CardArt(props: { side: 'front' | 'back' }) {
  return (
    <svg width="96" height="62" viewBox="0 0 96 62" fill="none" aria-hidden>
      <rect
        x="1"
        y="1"
        width="94"
        height="60"
        rx="7"
        className="fill-white stroke-ink-300"
        strokeWidth="1.5"
      />
      {props.side === 'front' ? (
        <>
          <rect
            x="9"
            y="12"
            width="24"
            height="32"
            rx="4"
            className="fill-brand-soft stroke-brand"
            strokeDasharray="3 2"
          />
          <rect x="40" y="14" width="44" height="4" rx="2" className="fill-ink-200" />
          <rect x="40" y="23" width="34" height="4" rx="2" className="fill-ink-200" />
          <rect x="40" y="32" width="38" height="4" rx="2" className="fill-ink-200" />
        </>
      ) : (
        <>
          <rect
            x="9"
            y="10"
            width="78"
            height="22"
            rx="3"
            className="fill-brand-soft stroke-brand"
            strokeDasharray="3 2"
          />
          <rect x="9" y="38" width="50" height="12" rx="2" className="fill-ink-200" />
        </>
      )}
    </svg>
  );
}

function StatementArt() {
  return (
    <svg width="64" height="76" viewBox="0 0 64 76" fill="none" aria-hidden>
      <rect
        x="1"
        y="1"
        width="62"
        height="74"
        rx="6"
        className="fill-white stroke-ink-300"
        strokeWidth="1.5"
      />
      <rect x="8" y="9" width="22" height="5" rx="2" className="fill-ink-200" />
      <rect
        x="8"
        y="20"
        width="30"
        height="14"
        rx="3"
        className="fill-brand-soft stroke-brand"
        strokeDasharray="3 2"
      />
      <rect x="8" y="42" width="48" height="3" rx="1.5" className="fill-ink-100" />
      <rect x="8" y="50" width="44" height="3" rx="1.5" className="fill-ink-100" />
      <rect x="8" y="58" width="40" height="3" rx="1.5" className="fill-ink-100" />
    </svg>
  );
}

function DocumentTypeChoice(props: { value: DocumentType; onChange: (v: DocumentType) => void }) {
  const options: Array<{ value: DocumentType; label: string; sub: string; icon: typeof BookOpen }> = [
    { value: 'passport', label: 'Passport', sub: 'Photo page', icon: BookOpen },
    { value: 'id_card', label: 'ID card', sub: 'Front and back', icon: CreditCard },
  ];
  return (
    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Document type">
      {options.map((o) => {
        const active = props.value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => props.onChange(o.value)}
            data-testid={`document-type-${o.value}`}
            className={`btn-press flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left ${
              active
                ? 'border-ink-950 bg-ink-950 text-white'
                : 'border-border bg-white text-ink-800 hover:border-ink-300'
            }`}
          >
            <o.icon size={17} className={active ? 'text-verdigris-300' : 'text-ink-500'} />
            <span>
              <span className="block text-[13px] font-semibold">{o.label}</span>
              <span className={`block text-[11.5px] ${active ? 'text-white/60' : 'text-ink-500'}`}>
                {o.sub}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function IdDocumentStep(props: { token: string; uploads: UploadCounts; onUploaded: () => void }) {
  const [type, setType] = useState<DocumentType>(props.uploads.id_back > 0 ? 'id_card' : 'passport');
  return (
    <div className="space-y-4" data-testid="step-id-document">
      <DocumentTypeChoice value={type} onChange={setType} />
      {type === 'passport' ? (
        <DocumentCapture
          key="passport"
          token={props.token}
          slot="id_front"
          title="Your passport photo page"
          expects="mrz"
          description="Lay it flat with the two lines of code at the bottom in view."
          illustration={<PassportArt />}
          alreadyUploaded={props.uploads.id_front > 0}
          onUploaded={props.onUploaded}
        />
      ) : (
        <>
          <DocumentCapture
            key="card-front"
            token={props.token}
            slot="id_front"
            title="Front of your ID card"
            expects="portrait"
            description="The side with your photo. Fit all four corners in the frame."
            illustration={<CardArt side="front" />}
            alreadyUploaded={props.uploads.id_front > 0}
            onUploaded={props.onUploaded}
          />
          <DocumentCapture
            key="card-back"
            token={props.token}
            slot="id_back"
            title="Back of your ID card"
            expects="code"
            description="Include any barcode or lines of code."
            illustration={<CardArt side="back" />}
            alreadyUploaded={props.uploads.id_back > 0}
            onUploaded={props.onUploaded}
          />
        </>
      )}
    </div>
  );
}

export function SelfieStep(props: { token: string; progress: LivenessProgress; onChange: () => void }) {
  return (
    <div data-testid="step-selfie">
      <LivenessCapture token={props.token} progress={props.progress} onChange={props.onChange} />
    </div>
  );
}

export function ProofOfAddressStep(props: { token: string; uploads: UploadCounts; onUploaded: () => void }) {
  return (
    <div data-testid="step-poa">
      <DocumentCapture
        token={props.token}
        slot="proof_of_address"
        title="A recent bill or bank statement"
        description="From the last three months, showing your name and address. A photo or a PDF."
        illustration={<StatementArt />}
        acceptPdf
        note="The PDF your bank or supplier sent, under 5 MB, is read automatically. A photo or a scan is checked by a person."
        alreadyUploaded={props.uploads.proof_of_address > 0}
        onUploaded={props.onUploaded}
      />
    </div>
  );
}
