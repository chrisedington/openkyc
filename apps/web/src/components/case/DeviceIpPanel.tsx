import { AlertTriangle, CheckCircle2, Globe, Laptop, MapPin, Shield, Wifi } from 'lucide-react';
import type { DeviceIpSnapshot } from '@openkyc/core/browser';
import { StatusChip } from '../StatusChip.tsx';
import { networkText, placeText } from './device-place.ts';

export function DeviceIpPanel({ report }: { report: DeviceIpSnapshot | null }) {
  if (!report) {
    return (
      <div className="surface-card p-8 text-center text-ink-500" data-testid="device-ip-empty">
        Device and IP intelligence is captured automatically when the applicant completes the hosted flow.
      </div>
    );
  }

  const place = placeText(report);
  const signals: {
    label: string;
    flagged: boolean;
    checked?: boolean;
    safeText: string;
    riskText: string;
  }[] = [
    {
      label: 'VPN / Proxy / Tor',
      flagged: report.isVpnOrTor,
      // No source of VPN and Tor addresses is installed: say so rather than report them absent.
      checked: report.isVpnOrTor,
      safeText: 'Not detected',
      riskText: 'Detected',
    },
    {
      label: 'Data center / Hosting ASN',
      flagged: report.isDataCenter,
      checked: report.isDataCenter || report.isp !== undefined,
      safeText: 'Residential / ISP',
      riskText: 'Cloud / Hosting',
    },
    {
      label: 'Headless / Emulator',
      flagged: report.isEmulatorOrHeadless,
      safeText: 'Standard browser',
      riskText: 'Automated runtime',
    },
    {
      label: 'Duplicate device fingerprint',
      flagged: report.duplicateFingerprintCaseIds.length > 0,
      safeText: 'Unique to this case',
      riskText: `${report.duplicateFingerprintCaseIds.length} other case(s)`,
    },
  ];

  return (
    <div className="space-y-5" data-testid="device-ip-panel">
      <div className="grid gap-4 md:grid-cols-3">
        <div className="surface-card p-4">
          <div className="flex items-center gap-2 text-ink-500">
            <Wifi size={14} strokeWidth={1.75} />
            <span className="font-mono text-[10.5px] uppercase tracking-wider">Network & IP</span>
          </div>
          <p className="mt-2 font-mono text-[16px] font-semibold text-ink-950 tabular">{report.ipAddress}</p>
          <p className="mt-1 text-[12px] text-ink-500">
            {networkText(report)}
            {report.asn ? ` · ${report.asn}` : ''}
          </p>
        </div>

        <div className="surface-card p-4">
          <div className="flex items-center gap-2 text-ink-500">
            <Globe size={14} strokeWidth={1.75} />
            <span className="font-mono text-[10.5px] uppercase tracking-wider">Geolocation</span>
          </div>
          <p
            className={`mt-2 text-[16px] font-semibold ${place.known ? 'text-ink-950' : 'text-ink-600'}`}
            data-testid="device-ip-location"
          >
            {place.headline}
          </p>
          {place.note ? (
            <p
              className="mt-1 text-[12px] leading-relaxed text-ink-500"
              data-testid="device-ip-location-note"
            >
              {place.note}
              {place.command ? (
                <>
                  {' '}
                  <code className="rounded bg-ink-100 px-1 py-0.5 font-mono text-[11px] text-ink-700">
                    {place.command}
                  </code>
                  .
                </>
              ) : null}
            </p>
          ) : null}
          <p className="mt-1 text-[12px] text-ink-500">
            Timezone: <span className="font-mono">{report.timezone ?? '—'}</span> · Lang:{' '}
            <span className="font-mono">{report.language ?? '—'}</span>
          </p>
          {place.creditDbIp ? (
            <p className="mt-2 text-[11px] text-ink-500">
              <a
                href="https://db-ip.com"
                target="_blank"
                rel="noreferrer"
                className="underline decoration-ink-300 underline-offset-2 transition-colors hover:text-ink-700"
                data-testid="device-ip-location-credit"
              >
                IP geolocation by DB-IP
              </a>
            </p>
          ) : null}
        </div>

        <div className="surface-card p-4">
          <div className="flex items-center gap-2 text-ink-500">
            <Laptop size={14} strokeWidth={1.75} />
            <span className="font-mono text-[10.5px] uppercase tracking-wider">Device runtime</span>
          </div>
          <p className="mt-2 text-[16px] font-semibold text-ink-950">
            {report.browser} on {report.os}
          </p>
          <p className="mt-1 text-[12px] text-ink-500 capitalize">
            {report.deviceType} · Fingerprint{' '}
            <span className="font-mono text-ink-600">
              {report.fingerprintHash?.slice(0, 12) ?? 'not captured'}
            </span>
          </p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="surface-card overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <span className="flex items-center gap-2 font-medium text-ink-950">
              <Shield size={15} className="text-brand" /> Risk & integrity signals
            </span>
            <span className="font-mono text-[12px] text-ink-500 tabular">Risk +{report.riskPoints}</span>
          </div>
          <div className="divide-y divide-border">
            {signals.map((sig) => (
              <div key={sig.label} className="flex items-center justify-between px-4 py-3">
                <span className="text-ink-700">{sig.label}</span>
                {sig.checked === false ? (
                  <StatusChip tone="neutral" size="xs">
                    Not checked
                  </StatusChip>
                ) : (
                  <StatusChip
                    tone={sig.flagged ? 'review' : 'approved'}
                    size="xs"
                    icon={sig.flagged ? <AlertTriangle size={11} /> : <CheckCircle2 size={11} />}
                  >
                    {sig.flagged ? sig.riskText : sig.safeText}
                  </StatusChip>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="surface-card p-4">
          <div className="flex items-center gap-2 font-medium text-ink-950">
            <MapPin size={15} className="text-brand" /> Distance cross-checks
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-ink-50 p-3.5">
              <p className="text-[11.5px] text-ink-500">IP ↔ Document country</p>
              <p className="mt-1 font-mono text-[18px] font-semibold text-ink-950 tabular">
                {report.distanceToDocumentKm !== null
                  ? `${report.distanceToDocumentKm.toLocaleString()} km`
                  : '—'}
              </p>
            </div>
            <div className="rounded-xl bg-ink-50 p-3.5">
              <p className="text-[11.5px] text-ink-500">IP ↔ Declared address</p>
              <p className="mt-1 font-mono text-[18px] font-semibold text-ink-950 tabular">
                {report.distanceToAddressKm !== null
                  ? `${report.distanceToAddressKm.toLocaleString()} km`
                  : '—'}
              </p>
            </div>
          </div>

          {report.warnings.length > 0 ? (
            <ul className="mt-4 space-y-1.5 rounded-xl bg-review-soft/70 p-3 text-[12.5px] text-review">
              {report.warnings.map((w) => (
                <li key={w} className="flex items-start gap-2">
                  <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                  <span>{w}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 rounded-xl bg-approved-soft/60 px-3 py-2 text-[12.5px] text-approved">
              No device or network anomalies detected for this session.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
