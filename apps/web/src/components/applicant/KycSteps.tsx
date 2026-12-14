import { Camera, CheckCircle2, FileUp, UserRound } from 'lucide-react';
import { ICAO_SPECIMEN_MRZ_TD3 } from '@openkyc/core/browser';

export function IdDocumentStep(props: {
  mrzLine1: string;
  mrzLine2: string;
  busy: boolean;
  uploaded: boolean;
  onChangeMrz: (line1: string, line2: string) => void;
  onUpload: () => void;
}) {
  return (
    <div className="space-y-3" data-testid="step-id-document">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-medium text-ink-700">Machine-readable zone (MRZ)</span>
        <button
          type="button"
          data-testid="fill-specimen-mrz"
          onClick={() => props.onChangeMrz(ICAO_SPECIMEN_MRZ_TD3[0], ICAO_SPECIMEN_MRZ_TD3[1])}
          className="text-[11.5px] font-medium text-brand hover:underline"
        >
          Fill ICAO specimen
        </button>
      </div>
      <input
        value={props.mrzLine1}
        onChange={(e) => props.onChangeMrz(e.target.value, props.mrzLine2)}
        placeholder="P<UTOERIKSSON<<ANNA<MARIA..."
        data-testid="mrz-line-1"
        className="w-full rounded-xl border border-border px-3 py-2 font-mono text-[11.5px]"
      />
      <input
        value={props.mrzLine2}
        onChange={(e) => props.onChangeMrz(props.mrzLine1, e.target.value)}
        placeholder="L898902C36UTO7408122F3004157..."
        data-testid="mrz-line-2"
        className="w-full rounded-xl border border-border px-3 py-2 font-mono text-[11.5px]"
      />
      <button
        type="button"
        disabled={props.busy}
        data-testid="upload-id-button"
        onClick={props.onUpload}
        className="btn-press flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong bg-ink-50/70 py-3.5 text-[13px] font-medium text-ink-800 hover:bg-ink-100/70"
      >
        {props.uploaded ? <CheckCircle2 size={16} className="text-approved" /> : <FileUp size={16} />}
        {props.uploaded ? 'Identity document uploaded' : 'Upload identity document'}
      </button>
    </div>
  );
}

export function SelfieStep(props: { busy: boolean; captured: boolean; onCapture: () => void }) {
  return (
    <div className="space-y-3" data-testid="step-selfie">
      <div className="flex h-44 items-center justify-center rounded-2xl bg-gradient-to-b from-ink-100 to-ink-200">
        <div className="flex h-32 w-24 items-end justify-center overflow-hidden rounded-[50%] border-2 border-dashed border-brand bg-white/70">
          <UserRound size={74} strokeWidth={1} className="-mb-2 text-ink-300" />
        </div>
      </div>
      <button
        type="button"
        disabled={props.busy}
        data-testid="capture-selfie-button"
        onClick={props.onCapture}
        className="btn-press flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-white py-2.5 text-[13px] font-medium text-ink-900 hover:bg-ink-50"
      >
        {props.captured ? <CheckCircle2 size={16} className="text-approved" /> : <Camera size={16} />}
        {props.captured ? 'Selfie captured & checked' : 'Capture quick selfie'}
      </button>
    </div>
  );
}

export function ProofOfAddressStep(props: {
  issueDate: string;
  text: string;
  busy: boolean;
  uploaded: boolean;
  onChangeDate: (v: string) => void;
  onChangeText: (v: string) => void;
  onUpload: () => void;
}) {
  return (
    <div className="space-y-3" data-testid="step-poa">
      <div>
        <label className="block text-[12px] font-medium text-ink-700">Document issue date</label>
        <input
          type="date"
          value={props.issueDate}
          onChange={(e) => props.onChangeDate(e.target.value)}
          className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-[13px]"
        />
      </div>
      <textarea
        rows={2}
        value={props.text}
        onChange={(e) => props.onChangeText(e.target.value)}
        placeholder="Optional extracted statement text (e.g. Issuer: Example Power Co, Address: 14 Oak Rd)"
        className="w-full rounded-xl border border-border p-2.5 text-[12.5px]"
      />
      <button
        type="button"
        disabled={props.busy}
        data-testid="upload-poa-button"
        onClick={props.onUpload}
        className="btn-press flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong bg-ink-50 py-3 text-[13px] font-medium text-ink-800"
      >
        {props.uploaded ? <CheckCircle2 size={16} className="text-approved" /> : <FileUp size={16} />}
        {props.uploaded ? 'Proof of address uploaded' : 'Upload utility bill or bank statement'}
      </button>
    </div>
  );
}
