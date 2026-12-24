import { ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { POLICY_LIMITS, type PolicyConfig } from '@openkyc/core/browser';
import { JudgesSetUp } from './JudgesSetUp.tsx';
import { PolicyChoice, PolicyNumber, PolicySection, PolicyToggle } from './PolicyFields.tsx';

/** "14 days" for 336 hours, "1 hour" for 60 minutes: a length in the unit people think in. */
export function plainly(n: number, unit: 'hours' | 'minutes'): string | undefined {
  if (!Number.isFinite(n)) return undefined;
  const [size, name] =
    unit === 'minutes'
      ? n >= 1440
        ? [1440, 'day']
        : n >= 60
          ? [60, 'hour']
          : [0, '']
      : n >= 24
        ? [24, 'day']
        : [0, ''];
  if (!size) return undefined;
  const value = Math.round((n / size) * 10) / 10;
  return `${value} ${name}${value === 1 ? '' : 's'}`;
}

const NEEDS_AUTO_APPROVAL = 'Turn on “Allow automatic approval” to use this.';

/**
 * What counts as a change to a policy. A policy published before the API rules existed has no value
 * for them, which means off: switching them on and off again leaves nothing to publish.
 */
export function comparablePolicy(config: PolicyConfig): unknown {
  const api = config.apiDecisions;
  return {
    ...config,
    apiDecisions: api?.enabled ? { enabled: true, allowApprove: api.allowApprove === true } : undefined,
    autoApprove: {
      ...config.autoApprove,
      requireConsensus: config.autoApprove.requireConsensus === true ? true : undefined,
      trustAddressProof: config.autoApprove.trustAddressProof === true ? true : undefined,
    },
  };
}

/**
 * Every rule of a policy a person can change, grouped by what it decides. `children` goes in the
 * risk group: the high-risk countries field, which keeps its own state.
 */
export function PolicyRules(props: {
  draft: PolicyConfig;
  issues: ReadonlyMap<string, string>;
  onChange: (next: PolicyConfig) => void;
  /** How many models judge in this workspace; null until known. */
  judgingModels: number | null;
  children: ReactNode;
}) {
  const { draft: p, issues, onChange } = props;
  // A policy saved before the rule existed has no value for it, which means off.
  const requireConsensus = p.autoApprove.requireConsensus === true;
  const L = POLICY_LIMITS;
  const timeouts = (patch: Partial<PolicyConfig['timeouts']>) =>
    onChange({ ...p, timeouts: { ...p.timeouts, ...patch } });
  const retention = (patch: Partial<PolicyConfig['retention']>) =>
    onChange({ ...p, retention: { ...p.retention, ...patch } });
  const second = (patch: Partial<PolicyConfig['secondApproval']>) =>
    onChange({ ...p, secondApproval: { ...p.secondApproval, ...patch } });
  const auto = (patch: Partial<PolicyConfig['autoApprove']>) =>
    onChange({ ...p, autoApprove: { ...p.autoApprove, ...patch } });

  return (
    <>
      <PolicySection title="Approving without a person">
        <PolicyToggle
          title="Allow automatic approval"
          help="Only up to the risk level below, with every check passed and no possible matches."
          checked={p.autoApprove.enabled}
          onChange={(enabled) => auto({ enabled })}
          testId="policy-auto-approve"
        />
        <PolicyChoice
          title="Highest risk approved automatically"
          help="Anything riskier waits for a person."
          options={[
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
          ]}
          value={p.autoApprove.maxRiskLevel}
          disabled={!p.autoApprove.enabled}
          dependsOn={NEEDS_AUTO_APPROVAL}
          onChange={(maxRiskLevel) => auto({ maxRiskLevel })}
          testId="policy-max-risk"
        />
        <PolicyToggle
          title="Count the built-in selfie check as a pass"
          help="The server checks a head turn with the same face throughout. A video of the person can still pass it. Off, a person confirms every selfie."
          checked={p.autoApprove.trustBuiltInLiveness}
          onChange={(trustBuiltInLiveness) => auto({ trustBuiltInLiveness })}
          testId="policy-trust-liveness"
        />
        <PolicyToggle
          title="Count a proof of address read from a PDF as a pass"
          help="The server reads the name, address and date in a PDF's text, and a forged PDF can state the right ones. Off by default, so a person confirms every proof of address."
          checked={p.autoApprove.trustAddressProof === true}
          onChange={(trustAddressProof) => auto({ trustAddressProof })}
          testId="policy-trust-address-proof"
        />
        <PolicyToggle
          title="Only when two or more models judge"
          help="Each model answers on its own, and the most cautious answer counts."
          checked={requireConsensus}
          disabled={!p.autoApprove.enabled}
          dependsOn={NEEDS_AUTO_APPROVAL}
          onChange={(next) => auto({ requireConsensus: next })}
          testId="policy-require-consensus"
        >
          <JudgesSetUp count={props.judgingModels} required={requireConsensus && p.autoApprove.enabled} />
        </PolicyToggle>
      </PolicySection>

      <PolicySection title="A second person agrees">
        <PolicyToggle
          title="On high risk"
          help="A different senior reviewer confirms the decision on a high-risk case."
          checked={p.secondApproval.requiredOnHighRisk}
          onChange={(requiredOnHighRisk) => second({ requiredOnHighRisk })}
          testId="policy-second-approval-high-risk"
        />
        <PolicyToggle
          title="On every decline"
          help="A different senior reviewer confirms each decline before the applicant is told."
          checked={p.secondApproval.requiredOnDecline}
          onChange={(requiredOnDecline) => second({ requiredOnDecline })}
          testId="policy-second-approval-decline"
        />
        <PolicyToggle
          title="On a confirmed sanctions match"
          help="A person always decides these cases; this adds a second, senior one."
          checked={p.secondApproval.requiredOnConfirmedSanctions}
          onChange={(requiredOnConfirmedSanctions) => second({ requiredOnConfirmedSanctions })}
          testId="policy-second-approval-sanctions"
        />
      </PolicySection>

      <PolicySection title="Decisions from your own system">
        <PolicyToggle
          title="Accept declines through the API"
          help="Your own system can decline a case waiting for review, naming the person who decided."
          checked={p.apiDecisions?.enabled ?? false}
          onChange={(enabled) =>
            onChange({
              ...p,
              apiDecisions: { enabled, allowApprove: enabled && (p.apiDecisions?.allowApprove ?? false) },
            })
          }
          testId="policy-api-decisions"
        />
        <PolicyToggle
          title="Accept approvals through the API too"
          help="Never over a sanctions match or an unresolved screening match."
          checked={p.apiDecisions?.allowApprove ?? false}
          disabled={!p.apiDecisions?.enabled}
          dependsOn="Turn on “Accept declines through the API” first."
          onChange={(allowApprove) => onChange({ ...p, apiDecisions: { enabled: true, allowApprove } })}
          testId="policy-api-approvals"
        />
      </PolicySection>

      <PolicySection title="Risk">
        {props.children}
        {p.subjectType === 'business' ? (
          <PolicyNumber
            title="Owners to identify"
            help="Anyone holding at least this share of the business is checked as a beneficial owner."
            unit="%"
            limit={L.uboThresholdPercent}
            value={p.uboThresholdPercent}
            error={issues.get('uboThresholdPercent')}
            onChange={(uboThresholdPercent) => onChange({ ...p, uboThresholdPercent })}
            testId="policy-ubo-threshold"
          />
        ) : (
          <PolicyNumber
            title="Proof of address no older than"
            help="One dated before this goes to a person. The date in a PDF is read automatically; on a photo or a scan, the person checks it."
            unit="days"
            limit={L.proofOfAddressMaxAgeDays}
            value={p.proofOfAddressMaxAgeDays}
            error={issues.get('proofOfAddressMaxAgeDays')}
            onChange={(proofOfAddressMaxAgeDays) => onChange({ ...p, proofOfAddressMaxAgeDays })}
            testId="policy-proof-of-address-age"
          />
        )}
      </PolicySection>

      <PolicySection title="Time limits">
        <PolicyNumber
          title="The applicant has"
          help="Then the case expires and the link stops working."
          unit="hours"
          limit={L.applicantHours}
          value={p.timeouts.applicantHours}
          hint={plainly(p.timeouts.applicantHours, 'hours')}
          error={issues.get('timeouts.applicantHours')}
          onChange={(applicantHours) => timeouts({ applicantHours })}
          testId="policy-timeout-applicant"
        />
        <PolicyNumber
          title="Checks may run for"
          help="Then the case goes to a person anyway, marked incomplete."
          unit="minutes"
          limit={L.investigationMinutes}
          value={p.timeouts.investigationMinutes}
          hint={plainly(p.timeouts.investigationMinutes, 'minutes')}
          error={issues.get('timeouts.investigationMinutes')}
          onChange={(investigationMinutes) => timeouts({ investigationMinutes })}
          testId="policy-timeout-checks"
        />
        <PolicyNumber
          title="A reviewer holds a case for"
          help="Then it goes back to the queue for anyone to pick up."
          unit="minutes"
          limit={L.claimLeaseMinutes}
          value={p.timeouts.claimLeaseMinutes}
          hint={plainly(p.timeouts.claimLeaseMinutes, 'minutes')}
          error={issues.get('timeouts.claimLeaseMinutes')}
          onChange={(claimLeaseMinutes) => timeouts({ claimLeaseMinutes })}
          testId="policy-timeout-claim"
        />
        <PolicyNumber
          title="Review is late after"
          help="A case waiting longer for a reviewer is recorded as late in the audit log."
          unit="hours"
          limit={L.reviewSlaHours}
          value={p.timeouts.reviewSlaHours}
          hint={plainly(p.timeouts.reviewSlaHours, 'hours')}
          error={issues.get('timeouts.reviewSlaHours')}
          onChange={(reviewSlaHours) => timeouts({ reviewSlaHours })}
          testId="policy-timeout-review"
        />
        <PolicyNumber
          title="A second approval is late after"
          help="A case waiting longer for its second approver is recorded as late in the audit log."
          unit="hours"
          limit={L.secondApprovalSlaHours}
          value={p.timeouts.secondApprovalSlaHours}
          hint={plainly(p.timeouts.secondApprovalSlaHours, 'hours')}
          error={issues.get('timeouts.secondApprovalSlaHours')}
          onChange={(secondApprovalSlaHours) => timeouts({ secondApprovalSlaHours })}
          testId="policy-timeout-second"
        />
      </PolicySection>

      <PolicySection
        title="Keeping data"
        note={
          <Link to="/retention" className="inline-flex items-center gap-1 text-brand hover:underline">
            What is held now <ArrowRight size={12} />
          </Link>
        }
      >
        <PolicyNumber
          title="Keep photos and files"
          help="Documents, selfies and other files the applicant sends are deleted this long after they are sent."
          unit="days"
          limit={L.documentImagesDays}
          value={p.retention.documentImagesDays}
          error={issues.get('retention.documentImagesDays')}
          onChange={(documentImagesDays) => retention({ documentImagesDays })}
          testId="policy-retention-files"
        />
        <PolicyNumber
          title="Keep personal data after a case closes"
          help="Then what the case holds about the person goes. Its outcome, decisions and the audit log stay."
          unit="days"
          limit={L.extractedDataDays}
          value={p.retention.extractedDataDays}
          error={issues.get('retention.extractedDataDays')}
          onChange={(extractedDataDays) => retention({ extractedDataDays })}
          testId="policy-retention-closed"
        />
      </PolicySection>
    </>
  );
}
