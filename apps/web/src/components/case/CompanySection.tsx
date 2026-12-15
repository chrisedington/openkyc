import { CheckHeading } from './CheckStatus.tsx';
import { ApplicationCard } from './DataView.tsx';
import { EvidenceDownload, EvidencePhoto, isImage } from './EvidenceFile.tsx';
import { OwnershipTreePanel } from './OwnershipTreePanel.tsx';
import { Section } from './Section.tsx';
import { SECTION_FOR_CHECK } from './SummarySection.tsx';
import type { CaseDetailPayload } from './types.ts';

/** The company: what the registry says, who owns and runs it, and the documents it sent. */
export function CompanySection({ caseId, data }: { caseId: string; data: CaseDetailPayload }) {
  const companyChecks = data.checks.filter((c) => SECTION_FOR_CHECK[c.kind] === 'company');
  const files = data.evidence.filter((e) => e.kind === 'corporate_document' && e.hasFile);

  return (
    <Section id="company" title="Company and owners">
      <div className="space-y-4">
        {!data.case.dataRemovedAt && (
          <ApplicationCard title="What the business gave" profile={data.subject?.profile ?? {}} />
        )}
        {(companyChecks.length > 0 || files.length > 0) && (
          <div className="surface-card space-y-4 p-5" data-testid="company-checks">
            {companyChecks.map((check) => (
              <CheckHeading key={check.id} check={check} />
            ))}
            {files.length > 0 && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {files.map((ev) =>
                  isImage(ev) ? (
                    <EvidencePhoto key={ev.id} caseId={caseId} evidence={ev} caption={ev.title} />
                  ) : (
                    <div key={ev.id} className="col-span-2">
                      <EvidenceDownload caseId={caseId} evidence={ev} />
                    </div>
                  ),
                )}
              </div>
            )}
          </div>
        )}
        <OwnershipTreePanel
          nodes={data.ownershipNodes}
          thresholdPercent={data.case.policySnapshot.uboThresholdPercent}
        />
      </div>
    </Section>
  );
}
