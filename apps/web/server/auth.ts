import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError } from 'better-auth/api';
import { emailOTP } from 'better-auth/plugins/email-otp';
import { organization } from 'better-auth/plugins/organization';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { passkey } from '@better-auth/passkey';
import { appUrl } from '@openkyc/core';
import type { OpenKycDb } from '@openkyc/db';
import * as schema from '@openkyc/db';
import type { ServerConfig } from './config.ts';
import { createWindowCounter } from './middleware.ts';
import {
  assertSignUpAllowed,
  codeWithheld,
  CODES_PER_ADDRESS_PER_HOUR,
  SignUpRefused,
} from './signup-policy.ts';

/** Header the server sets from the real client address; any client-sent value is replaced. */
export const CLIENT_IP_HEADER = 'x-openkyc-client-ip';

export function createAuth(db: OpenKycDb, config: ServerConfig) {
  const parsedOrigin = new URL(config.appUrl);
  const countCode = createWindowCounter({ max: CODES_PER_ADDRESS_PER_HOUR, windowMs: 60 * 60 * 1000 });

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
        expiresIn: 600,
        async sendVerificationOTP({ email, otp, type }) {
          const withheld = await codeWithheld(db, config.registrationMode, email, countCode);
          if (withheld) {
            // The caller is told it was sent either way, so no one learns which addresses have accounts.
            console.info(JSON.stringify({ event: 'auth.code_withheld', reason: withheld }));
            return;
          }
          const subject =
            type === 'sign-in'
              ? `Your OpenKYC sign-in code: ${otp}`
              : `Your OpenKYC verification code: ${otp}`;
          await config.mail.send({
            to: email,
            subject,
            text: `Use code ${otp} to continue signing in to OpenKYC. This code expires in 10 minutes.`,
          });
        },
      }),
      twoFactor({
        issuer: 'OpenKYC',
        totpOptions: { digits: 6, period: 30 },
        backupCodeOptions: { amount: 10, length: 10, storeBackupCodes: 'encrypted' },
      }),
      passkey({
        rpID: parsedOrigin.hostname,
        rpName: 'OpenKYC',
        origin: parsedOrigin.origin,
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
