import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import {
  APIError,
  createAuthMiddleware,
  formCsrfMiddleware,
  getSessionFromCtx,
  isAPIError,
} from 'better-auth/api';
import { emailOTP } from 'better-auth/plugins/email-otp';
import { organization } from 'better-auth/plugins/organization';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { passkey } from '@better-auth/passkey';
import { appUrl } from '@openkyc/core';
import { and, eq, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { forgetTrustedBrowsers, secondFactorOn, type OpenKycDb } from '@openkyc/db';
import * as schema from '@openkyc/db';
import type { ServerConfig } from './config.ts';
import { createWindowCounter, hasRecentStepUp, rateLimitKey } from './middleware.ts';
import {
  refuseUnconfirmedChange,
  SECOND_FACTOR_CHANGES,
  SECOND_FACTOR_OFF,
  SECOND_FACTOR_SET_UP,
  STEP_UP_REQUIRED,
} from './second-factor-changes.ts';
import {
  assertSignUpAllowed,
  codeRequestAllowed,
  CODES_PER_ADDRESS_PER_CLIENT_PER_HOUR,
  codeUsable,
  CODES_PER_ADDRESS_PER_HOUR,
  SignUpRefused,
} from './signup-policy.ts';

/** Header the server sets from the real client address; any client-sent value is replaced. */
export const CLIENT_IP_HEADER = 'x-openkyc-client-ip';

/** The one endpoint that emails a code; the others that would are closed in app.ts. */
const CODE_ENDPOINT = '/email-otp/send-verification-otp';
const CODE_SIGN_IN_ENDPOINT = '/sign-in/email-otp';
const PASSKEY_ENROLLMENT_PATHS = new Set([
  '/passkey/generate-register-options',
  '/passkey/verify-registration',
]);
const CODE_LIFETIME_SECONDS = 600;
const CodeRequestSchema = z.object({ email: z.string(), type: z.string() });
const CodeSignInSchema = z.object({ email: z.string() });

/**
 * Keeps a code from living past twice its lifetime from when it was first issued. Renewing a code
 * sets its expiry from the moment of renewal, so a renewal that lands just as the code turns ten
 * minutes old would otherwise carry it a little past twenty.
 */
export async function capCodeLifetime(db: OpenKycDb, identifier: string): Promise<void> {
  const { verifications } = schema;
  await db
    .update(verifications)
    .set({
      expiresAt: sql`least(${verifications.expiresAt}, ${verifications.createdAt} + make_interval(secs => ${2 * CODE_LIFETIME_SECONDS}))`,
    })
    .where(eq(verifications.identifier, identifier));
}

/** A mail failure's code (such as EAUTH or ETLS) for the log, never its message, which can name the recipient. */
function mailErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }
  return error instanceof Error ? error.name : 'unknown';
}

/**
 * Better Auth asks for the second factor only after a password sign-in. A sign-in code is a first
 * factor too, so the plugin's own step follows it as well, trusted browsers and all: otherwise anyone
 * who can read the inbox gets past the authenticator app. The plugin's one after-hook is that step.
 */
function askSecondFactorAfterCodes(plugin: ReturnType<typeof twoFactor>): void {
  for (const hook of plugin.hooks.after) {
    const afterPassword = hook.matcher.bind(hook);
    hook.matcher = (context) => afterPassword(context) || context.path === CODE_SIGN_IN_ENDPOINT;
  }
}

export function createAuth(db: OpenKycDb, config: ServerConfig) {
  const parsedOrigin = new URL(config.appUrl);
  const hour = 60 * 60 * 1000;
  const codeCounts = {
    perClient: createWindowCounter({ max: CODES_PER_ADDRESS_PER_CLIENT_PER_HOUR, windowMs: hour }),
    perAddress: createWindowCounter({ max: CODES_PER_ADDRESS_PER_HOUR, windowMs: hour }),
  };
  const secondFactor = twoFactor({
    issuer: 'OpenKYC',
    totpOptions: { digits: 6, period: 30 },
    backupCodeOptions: { amount: 10, length: 10, storeBackupCodes: 'encrypted' },
    // Someone without a password can set one up too: they confirm it is them instead (see below).
    allowPasswordless: true,
  });
  askSecondFactorAfterCodes(secondFactor);

  return betterAuth({
    appName: 'OpenKYC',
    baseURL: config.appUrl,
    basePath: '/api/auth',
    secret: config.authSecret,
    trustedOrigins: config.trustedOrigins,
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: schema.users,
        session: schema.sessions,
        account: schema.accounts,
        verification: schema.verifications,
        twoFactor: schema.twoFactors,
        passkey: schema.passkeys,
        organization: schema.organizations,
        member: schema.members,
        invitation: schema.invitations,
      },
    }),
    emailAndPassword: {
      enabled: !config.disablePasswordLogin,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },
    socialProviders:
      config.googleClientId && config.googleClientSecret
        ? {
            google: {
              clientId: config.googleClientId,
              clientSecret: config.googleClientSecret,
            },
          }
        : undefined,
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      freshAge: 60 * 60,
    },
    account: {
      encryptOAuthTokens: true,
    },
    rateLimit: {
      enabled: config.appEnv !== 'test',
      window: 60,
      max: 60,
      customRules: {
        '/email-otp/send-verification-otp': { window: 300, max: 5 },
        '/sign-in/email-otp': { window: 300, max: 10 },
        '/sign-in/email': { window: 300, max: 10 },
        '/two-factor/verify-totp': { window: 300, max: 10 },
      },
    },
    hooks: {
      // Runs once a code is issued or renewed: however the renewal was timed, the code lives no
      // more than twenty minutes from when it was first issued.
      after: createAuthMiddleware(async (ctx) => {
        // Signing in again from a browser that still holds a session, as "Sign in again" does, ends
        // the session it held: the new one replaces it rather than joining it. Runs before the
        // two-factor plugin's hook, which takes the browser's session away while a code is awaited.
        const created = ctx.context.newSession;
        if (created) {
          const held = await ctx.getSignedCookie(
            ctx.context.authCookies.sessionToken.name,
            ctx.context.secret,
          );
          if (held && held !== created.session.token) {
            const previous = await ctx.context.internalAdapter.findSession(held);
            if (previous?.user.id === created.user.id) await ctx.context.internalAdapter.deleteSession(held);
          }
          // Turned off: no browser trusted before may skip a second factor set up again later.
          if (ctx.path === SECOND_FACTOR_OFF && !isAPIError(ctx.context.returned)) {
            await forgetTrustedBrowsers(db, created.user.id);
          }
        }
        if (ctx.path !== CODE_ENDPOINT) return;
        const body = CodeRequestSchema.safeParse(ctx.body);
        if (!body.success) return;
        await capCodeLifetime(db, `${body.data.type}-otp-${body.data.email.toLowerCase()}`);
      }),
      // Runs before a code is issued or reused, so a refused request changes no code at all.
      before: createAuthMiddleware(async (ctx) => {
        if (PASSKEY_ENROLLMENT_PATHS.has(ctx.path)) {
          const signedIn = await getSessionFromCtx(ctx, { disableRefresh: true });
          if (!signedIn) return;
          if (!(await hasRecentStepUp(db, { userId: signedIn.user.id, sessionId: signedIn.session.id }))) {
            throw new APIError('FORBIDDEN', {
              message: 'Confirm it is you to continue.',
              code: STEP_UP_REQUIRED,
            });
          }
          return;
        }
        if (SECOND_FACTOR_CHANGES.has(ctx.path)) {
          // Without a session, the endpoint refuses on its own.
          const signedIn = await getSessionFromCtx(ctx, { disableRefresh: true });
          if (!signedIn) return;
          const credential = await ctx.context.internalAdapter.findCredentialAccount(signedIn.user.id);
          await refuseUnconfirmedChange(db, {
            userId: signedIn.user.id,
            sessionId: signedIn.session.id,
            hasPassword: Boolean(credential?.password),
          });
          // Set up from off: no browser trusted before may skip the new factor. Forgetting them as it
          // was turned off is not enough, since a sign-in at that moment can renew a browser's trust
          // after they are forgotten. While it is off, Better Auth trusts and renews no browser.
          if (ctx.path === SECOND_FACTOR_SET_UP && !(await secondFactorOn(db, signedIn.user.id))) {
            await forgetTrustedBrowsers(db, signedIn.user.id);
          }
          return;
        }
        if (ctx.path === CODE_SIGN_IN_ENDPOINT) {
          // Capped again as a code is used, so a renewal whose own cap never ran still ends on time.
          const body = CodeSignInSchema.safeParse(ctx.body);
          if (body.success) await capCodeLifetime(db, `sign-in-otp-${body.data.email.toLowerCase()}`);
          return;
        }
        if (ctx.path !== CODE_ENDPOINT) return;
        // The endpoint's own check on where the request came from, run here first: an answer below
        // that skips the endpoint must not reach a request the endpoint would refuse, or the
        // refusal would mark the addresses that have accounts.
        await formCsrfMiddleware(ctx);
        const body = CodeRequestSchema.safeParse(ctx.body);
        if (!body.success) return;
        // Only sign-in codes are used. Any other type is refused before the account lookup, so the
        // answer is the same for every address.
        if (body.data.type !== 'sign-in') {
          throw new APIError('BAD_REQUEST', {
            message: 'Only sign-in codes are sent.',
            code: 'UNSUPPORTED_CODE',
          });
        }
        // Better Auth's own check on the address, made first, so a malformed one gets one answer
        // whoever it names.
        const address = body.data.email.toLowerCase();
        if (!z.email().safeParse(address).success) {
          throw new APIError('BAD_REQUEST', {
            message: 'Enter a valid email address.',
            code: 'INVALID_EMAIL',
          });
        }
        const client = rateLimitKey(ctx.headers?.get(CLIENT_IP_HEADER) ?? 'server');
        if (!codeRequestAllowed(address, client, codeCounts)) {
          // Every address is counted alike, so this answer says nothing about who has an account.
          console.info(JSON.stringify({ event: 'auth.code_withheld', reason: 'too_many_codes' }));
          throw new APIError('TOO_MANY_REQUESTS', {
            message:
              'Too many codes were asked for this address in the last hour. Use a code you already have, or try again later.',
            code: 'TOO_MANY_CODES',
          });
        }
        // Reusing a code renews its expiry; a code first issued over 10 minutes ago is replaced instead.
        // One delete that checks the age itself, so a request running alongside can never remove
        // the replacement another has just issued and emailed.
        const issuedBefore = new Date(Date.now() - CODE_LIFETIME_SECONDS * 1000);
        await db
          .delete(schema.verifications)
          .where(
            and(
              eq(schema.verifications.identifier, `${body.data.type}-otp-${address}`),
              lt(schema.verifications.createdAt, issuedBefore),
            ),
          );
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            try {
              await assertSignUpAllowed(db, config.registrationMode, {
                email: user.email,
                emailVerified: Boolean(user.emailVerified),
              });
            } catch (error) {
              if (error instanceof SignUpRefused) {
                throw new APIError('FORBIDDEN', { message: error.message, code: error.code });
              }
              throw error;
            }
          },
        },
      },
    },
    advanced: {
      // Better Auth skips its origin checks when it detects a test run; this keeps them on, so tests
      // run the checks production does.
      disableOriginCheck: false,
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      useSecureCookies: config.appUrl.startsWith('https://'),
      cookiePrefix: 'openkyc',
      defaultCookieAttributes: {
        sameSite: 'lax',
        httpOnly: true,
      },
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: CODE_LIFETIME_SECONDS,
        // Asking again resends the code already issued, so no one else's request can void the one
        // a person is about to type. The hook below keeps a reused code from living past 20 minutes.
        resendStrategy: 'reuse',
        async sendVerificationOTP({ email, otp, type }) {
          // Every address within the limits has a code stored, so guessing at one answers alike
          // whoever it names; only an address that can use the code is emailed it.
          if (!(await codeUsable(db, config.registrationMode, email))) {
            console.info(JSON.stringify({ event: 'auth.code_withheld', reason: 'no_account' }));
            return;
          }
          const subject =
            type === 'sign-in'
              ? `Your OpenKYC sign-in code: ${otp}`
              : `Your OpenKYC verification code: ${otp}`;
          // Not awaited: waiting on the mail server only when a code is sent would let the response
          // time show which addresses have accounts.
          void config.mail
            .send({
              to: email,
              subject,
              text: `Use code ${otp} to continue signing in to OpenKYC. This code expires in 10 minutes.`,
            })
            .catch((error: unknown) => {
              console.error(JSON.stringify({ event: 'auth.code_send_failed', error: mailErrorCode(error) }));
            });
        },
      }),
      secondFactor,
      passkey({
        rpID: parsedOrigin.hostname,
        rpName: 'OpenKYC',
        origin: parsedOrigin.origin,
        authenticatorSelection: { userVerification: 'required' },
        authentication: {
          async afterVerification({ verification }) {
            const { credentialID, userVerified } = verification.authenticationInfo;
            if (!userVerified) return;
            await db
              .update(schema.passkeys)
              .set({ verifiedSignIn: true })
              .where(eq(schema.passkeys.credentialID, credentialID));
          },
        },
      }),
      organization({
        allowUserToCreateOrganization: config.deploymentMode === 'cloud',
        creatorRole: 'owner',
        invitationExpiresIn: 60 * 60 * 48,
        requireEmailVerificationOnInvitation: true,
        async sendInvitationEmail(data) {
          const inviteUrl = appUrl(`/login?invite=${encodeURIComponent(data.invitation.id)}`, config.appUrl);
          await config.mail.send({
            to: data.email,
            subject: `Join ${data.organization.name} on OpenKYC`,
            text: `You were invited to join ${data.organization.name} on OpenKYC. Accept your invitation: ${inviteUrl}`,
          });
        },
      }),
    ],
  });
}

export type OpenKycAuth = ReturnType<typeof createAuth>;
