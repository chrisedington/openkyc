import { hasPassword, type MePayload } from '../AppShell.tsx';
import { PasskeysCard } from './PasskeysCard.tsx';
import { SessionsCard } from './SessionsCard.tsx';
import { TwoFactorCard } from './TwoFactorCard.tsx';

/** How this person signs in, and where they are signed in now. */
export function SecurityTab({
  me,
  stepUpOk,
  onStepUpNeeded,
  onPasskeyAdded,
  onSecondFactorChanged,
}: {
  me: MePayload;
  stepUpOk: boolean;
  onStepUpNeeded: () => void;
  onPasskeyAdded: (message: string) => void;
  /** Turning the app on or off replaces the session, and a confirmation stays with the old one. */
  onSecondFactorChanged: (message: string) => void;
}) {
  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <PasskeysCard
        passkeys={me.security.passkeys}
        stepUpOk={stepUpOk}
        onStepUpNeeded={onStepUpNeeded}
        onAdded={onPasskeyAdded}
      />
      <TwoFactorCard
        enabled={me.security.twoFactorEnabled}
        hasPassword={hasPassword(me)}
        usesGoogle={me.security.methods.some((m) => m.providerId === 'google')}
        stepUpOk={stepUpOk}
        onStepUpNeeded={onStepUpNeeded}
        onChanged={onSecondFactorChanged}
      />
      <SessionsCard className="lg:col-span-2" />
    </div>
  );
}
