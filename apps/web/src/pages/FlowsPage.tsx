import { useState } from 'react';
import { flushSync } from 'react-dom';
import { isAdminRole } from '@openkyc/core/browser';
import { hasPassword, type MePayload } from '../components/AppShell.tsx';
import { LeaveGuard } from '../components/LeaveGuard.tsx';
import { Tabs } from '../components/Tabs.tsx';
import { QuestionnaireBuilder } from '../components/flows/QuestionnaireBuilder.tsx';
import { WorkflowEditor } from '../components/flows/WorkflowEditor.tsx';
import { focusStepUp, StepUpBanner } from '../components/settings/StepUpBanner.tsx';

type Section = 'workflows' | 'questionnaires';

const SECTIONS = [
  { id: 'workflows', label: 'Flows', testId: 'flows-tab-workflows' },
  { id: 'questionnaires', label: 'Questionnaires', testId: 'flows-tab-questionnaires' },
] as const;

/** Flows, and the questionnaires a flow can ask: each edited as a draft and published as a new version. */
export function FlowsPage({ me }: { me: MePayload }) {
  const [section, setSection] = useState<Section>('workflows');
  const [unpublishedFlows, setUnpublishedFlows] = useState<string[]>([]);
  const [unpublishedQuestionnaires, setUnpublishedQuestionnaires] = useState<string[]>([]);
  const [stepUpOk, setStepUpOk] = useState(me.security.stepUpActive);
  const needStepUp = () => {
    flushSync(() => setStepUpOk(false));
    focusStepUp();
  };
  const canPublish = isAdminRole(me.user.role);

  return (
    <div className="p-4 sm:p-6" data-testid="flows-page">
      <LeaveGuard unpublished={[...unpublishedFlows, ...unpublishedQuestionnaires]} />
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="heading-balance text-[20px] font-semibold tracking-tight text-ink-950">Flows</h1>
          <p className="body-pretty mt-0.5 max-w-3xl text-[13px] text-ink-600">
            A flow is the steps a case goes through: what the applicant is asked for, and which checks run.
            Publishing makes a new version for new cases; open cases keep the one they started with.
          </p>
        </div>
        <Tabs
          tabs={SECTIONS}
          selected={section}
          onSelect={setSection}
          label="What to edit"
          panelId="flows-panel"
        />
      </div>

      {canPublish && (
        <div className="mt-5">
          <StepUpBanner
            keepEditorOpen
            active={stepUpOk}
            hasPassword={hasPassword(me)}
            onConfirmed={() => setStepUpOk(true)}
          />
        </div>
      )}

      {/* Both editors stay mounted, so moving between them keeps what each has not published. */}
      <div id="flows-panel" role="tabpanel" aria-label={section === 'workflows' ? 'Flows' : 'Questionnaires'}>
        <div className="mt-6" hidden={section !== 'workflows'}>
          <WorkflowEditor
            canPublish={canPublish}
            onUnpublished={setUnpublishedFlows}
            onStepUpNeeded={needStepUp}
          />
        </div>
        <div className="mt-6" hidden={section !== 'questionnaires'}>
          <QuestionnaireBuilder
            canPublish={canPublish}
            onUnpublished={setUnpublishedQuestionnaires}
            onStepUpNeeded={needStepUp}
          />
        </div>
      </div>
    </div>
  );
}
