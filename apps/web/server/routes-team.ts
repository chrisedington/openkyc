import { randomUUID } from 'node:crypto';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import {
  ADMIN_ROLES,
  INVITATION_TTL_MS,
  ROLE_COPY,
  TENANT_ROLES,
  appUrl,
  canGrantRole,
  checkMemberChange,
  invitationStateOf,
  invitationTransition,
  type TenantRole,
} from '@openkyc/core';
import {
  appendAuditEvent,
  invitations,
  members,
  organizations,
  sessions,
  users,
  withTenant,
  type DbRuntime,
  type TenantTx,
} from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import { inviteeSignIn, type ServerConfig } from './config.ts';
import {
  createGuard,
  createRateLimiter,
  resolveSignedInUser,
  sessionAuth,
  type AppVariables,
} from './middleware.ts';

const AcceptBody = z.object({ name: z.string().trim().min(1).max(80).optional() });
const InviteBody = z.object({ email: z.email().max(254), role: z.enum(TENANT_ROLES) });
const RoleBody = z.object({ role: z.enum(TENANT_ROLES) });

const lower = (email: string) => email.trim().toLowerCase();

type Refusal = { status: 400 | 401 | 403 | 404 | 409 | 410; error: string; message: string };
const refuse = (c: Context, r: Refusal) => c.json({ error: r.error, message: r.message }, r.status);

/** The workspace's owners, locked, so two people cannot each demote the other at once. */
async function lockedOwnerCount(tx: TenantTx, tenantId: string): Promise<number> {
  const owners = await tx
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.organizationId, tenantId), eq(members.role, 'owner')))
    .for('update');
  return owners.length;
}

/**
 * The team: who is in the workspace, who is invited, and the changes between. Every change checks
 * OpenKYC's roles, asks for step-up when it widens or alters access, and writes the audit log.
 */
export function registerTeamRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
  config: ServerConfig,
): void {
  const guard = createGuard(runtime, auth);
  const invitationLimiter = createRateLimiter(config)({ name: 'invitation', max: 30, windowMs: 60_000 });

  app.get('/api/v1/team', guard({ sessionOnly: true }), async (c) => {
    const authCtx = sessionAuth(c);
    const teamMembers = await runtime.db
      .select({
        id: members.id,
        userId: members.userId,
        role: members.role,
        name: users.name,
        email: users.email,
        twoFactorEnabled: users.twoFactorEnabled,
        createdAt: members.createdAt,
      })
      .from(members)
      .innerJoin(users, eq(members.userId, users.id))
      .where(eq(members.organizationId, authCtx.tenantId));
    const pending = await runtime.db
      .select({
        id: invitations.id,
        email: invitations.email,
        role: invitations.role,
        expiresAt: invitations.expiresAt,
        createdAt: invitations.createdAt,
        inviterName: users.name,
      })
      .from(invitations)
      .innerJoin(users, eq(invitations.inviterId, users.id))
      .where(
        and(
          eq(invitations.organizationId, authCtx.tenantId),
          eq(invitations.status, 'pending'),
          gt(invitations.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(invitations.createdAt));
    return c.json({
      members: teamMembers,
      invitations: pending.map((i) => ({ ...i, inviteUrl: appUrl(`/invite/${i.id}`, config.appUrl) })),
      signIn: inviteeSignIn(config),
    });
  });

  app.post(
    '/api/v1/team/invitations',
    guard({ sessionOnly: true, roles: ADMIN_ROLES, stepUp: true }),
    async (c) => {
      const authCtx = sessionAuth(c);
      const body = InviteBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) {
        return refuse(c, {
          status: 400,
          error: 'validation_error',
          message: 'Give an email address and a role.',
        });
      }
      const { role } = body.data;
      const email = lower(body.data.email);
      const signIn = inviteeSignIn(config);
      if (!signIn.emailCode && !signIn.google) {
        return refuse(c, {
          status: 409,
          error: 'no_sign_in_method',
          message:
            'No one could accept an invitation yet: this server sends no email and Google sign-in is off. Set SMTP_HOST or turn on Google sign-in first.',
        });
      }
      if (!canGrantRole(authCtx.role, role)) {
        return refuse(c, { status: 403, error: 'owner_only', message: 'Only an owner can invite an owner.' });
      }

      const outcome = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
        const [already] = await tx
          .select({ id: members.id })
          .from(members)
          .innerJoin(users, eq(members.userId, users.id))
          .where(and(eq(members.organizationId, authCtx.tenantId), sql`lower(${users.email}) = ${email}`))
          .limit(1);
        if (already) return { already: true } as const;

        // Inviting the same address again replaces the earlier invitation, so only one link works.
        const earlier = await tx
          .select({ id: invitations.id })
          .from(invitations)
          .where(
            and(
              eq(invitations.organizationId, authCtx.tenantId),
              eq(invitations.status, 'pending'),
              sql`lower(${invitations.email}) = ${email}`,
            ),
          )
          .for('update');
        for (const { id } of earlier) {
          await tx
            .update(invitations)
            .set({ status: invitationTransition('pending', 'revoke') ?? 'revoked' })
            .where(eq(invitations.id, id));
        }

        const id = `inv_${randomUUID()}`;
        const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
        await tx.insert(invitations).values({
          id,
          organizationId: authCtx.tenantId,
          email,
          role,
          status: 'pending',
          expiresAt,
          inviterId: authCtx.userId,
        });
        await appendAuditEvent(tx, {
          tenantId: authCtx.tenantId,
          action: 'team.invited',
          actorKind: 'user',
          actorUserId: authCtx.userId,
          metadata: { invitationId: id, role, replaced: earlier.map((e) => e.id) },
        });
        const [org] = await tx
          .select({ name: organizations.name })
          .from(organizations)
          .where(eq(organizations.id, authCtx.tenantId));
        return { id, expiresAt, workspace: org?.name ?? 'a workspace' } as const;
      });
      if ('already' in outcome) {
        return refuse(c, {
          status: 409,
          error: 'already_member',
          message: `${email} is already in this workspace.`,
        });
      }

      const inviteUrl = appUrl(`/invite/${outcome.id}`, config.appUrl);
      const sent = await config.mail
        .send({
          to: email,
          subject: `${authCtx.userName} invited you to ${outcome.workspace} on OpenKYC`,
          text: [
            `${authCtx.userName} invited you to join ${outcome.workspace} on OpenKYC as ${ROLE_COPY[role].label.toLowerCase()}.`,
            '',
            `Accept the invitation: ${inviteUrl}`,
            '',
            'Sign in with this email address to accept it. The link works for 48 hours.',
          ].join('\n'),
        })
        .catch(() => ({ delivered: false }));
      return c.json(
        {
          invitation: { id: outcome.id, email, role, expiresAt: outcome.expiresAt.toISOString() },
          inviteUrl,
          emailed: sent.delivered,
        },
        201,
      );
    },
  );

  app.post(
    '/api/v1/team/invitations/:id/revoke',
    guard({ sessionOnly: true, roles: ADMIN_ROLES }),
    async (c) => {
      const authCtx = sessionAuth(c);
      const refusal = await withTenant(runtime.db, authCtx.tenantId, async (tx): Promise<Refusal | null> => {
        const [row] = await tx
          .select({ status: invitations.status })
          .from(invitations)
          .where(and(eq(invitations.id, c.req.param('id')), eq(invitations.organizationId, authCtx.tenantId)))
          .for('update');
        if (!row) return { status: 404, error: 'not_found', message: 'No such invitation.' };
        const next = invitationTransition(invitationStateOf(row.status), 'revoke');
        if (!next) {
          return {
            status: 409,
            error: 'not_pending',
            message: 'That invitation was already used or withdrawn.',
          };
        }
        await tx
          .update(invitations)
          .set({ status: next })
          .where(eq(invitations.id, c.req.param('id')));
        await appendAuditEvent(tx, {
          tenantId: authCtx.tenantId,
          action: 'team.invitation_revoked',
          actorKind: 'user',
          actorUserId: authCtx.userId,
          metadata: { invitationId: c.req.param('id') },
        });
        return null;
      });
      return refusal ? refuse(c, refusal) : c.json({ ok: true });
    },
  );

  // Read by the invitation page, before the person has an account. The link is the lookup key.
  app.get('/api/invitations/:id', invitationLimiter, async (c) => {
    const [row] = await runtime.db
      .select({
        email: invitations.email,
        role: invitations.role,
        status: invitations.status,
        expiresAt: invitations.expiresAt,
        workspace: organizations.name,
        inviterName: users.name,
      })
      .from(invitations)
      .innerJoin(organizations, eq(invitations.organizationId, organizations.id))
      .innerJoin(users, eq(invitations.inviterId, users.id))
      .where(eq(invitations.id, c.req.param('id')))
      .limit(1);
    if (!row)
      return refuse(c, { status: 404, error: 'not_found', message: 'This invitation link is not valid.' });
    const stored = invitationStateOf(row.status);
    const state = stored === 'pending' && row.expiresAt <= new Date() ? 'expired' : stored;
    const user = await resolveSignedInUser(runtime, auth, c.req.raw.headers);
    return c.json({
      workspace: row.workspace,
      role: row.role,
      email: row.email,
      state,
      expiresAt: row.expiresAt.toISOString(),
      inviterName: row.inviterName,
      signedInAs: user?.email ?? null,
      // An account made by an emailed code has no name yet; teammates should see one.
      needsName: Boolean(user && !user.name.trim()),
      signIn: inviteeSignIn(config),
    });
  });

  app.post('/api/invitations/:id/accept', invitationLimiter, async (c) => {
    const user = await resolveSignedInUser(runtime, auth, c.req.raw.headers);
    if (!user) return refuse(c, { status: 401, error: 'unauthorized', message: 'Sign in to accept it.' });
    const given = AcceptBody.safeParse(await c.req.json().catch(() => ({})));
    const name = given.success ? given.data.name : undefined;
    const id = c.req.param('id');
    const [found] = await runtime.db
      .select({ tenantId: invitations.organizationId })
      .from(invitations)
      .where(eq(invitations.id, id))
      .limit(1);
    if (!found)
      return refuse(c, { status: 404, error: 'not_found', message: 'This invitation link is not valid.' });

    const outcome = await withTenant(
      runtime.db,
      found.tenantId,
      async (tx): Promise<Refusal | { role: TenantRole }> => {
        const [row] = await tx
          .select()
          .from(invitations)
          .where(and(eq(invitations.id, id), eq(invitations.organizationId, found.tenantId)))
          .for('update');
        if (!row) return { status: 404, error: 'not_found', message: 'This invitation link is not valid.' };
        const role = row.role as TenantRole;
        const [membership] = await tx
          .select({ id: members.id })
          .from(members)
          .where(and(eq(members.organizationId, found.tenantId), eq(members.userId, user.userId)));

        let state = invitationStateOf(row.status);
        if (state === 'pending' && row.expiresAt <= new Date()) {
          state = invitationTransition(state, 'expire') ?? 'expired';
          await tx.update(invitations).set({ status: state }).where(eq(invitations.id, id));
        }
        if (state === 'accepted' && membership) return { role };
        // A pending link is only as good as its inviter's access now. One whose inviter left, or can
        // no longer give this role, is withdrawn rather than honoured.
        if (state === 'pending') {
          const [inviter] = await tx
            .select({ role: members.role })
            .from(members)
            .where(and(eq(members.organizationId, found.tenantId), eq(members.userId, row.inviterId)));
          if (!inviter || !canGrantRole(inviter.role as TenantRole, role)) {
            state = invitationTransition(state, 'revoke') ?? 'revoked';
            await tx.update(invitations).set({ status: state }).where(eq(invitations.id, id));
            await appendAuditEvent(tx, {
              tenantId: found.tenantId,
              action: 'team.invitation_revoked',
              // Withdrawn by the server when this person tried it, not by their choice.
              actorKind: 'user',
              actorUserId: user.userId,
              metadata: { invitationId: id, reason: 'sender_lost_access' },
            });
          }
        }
        if (state !== 'pending') {
          return {
            status: 410,
            error: `invitation_${state}`,
            message:
              state === 'expired'
                ? 'This invitation has run out. Ask for a new one.'
                : 'This invitation can no longer be used. Ask for a new one.',
          };
        }
        // The link alone is not enough: the person must have proved they own the invited address.
        if (!user.emailVerified || lower(user.email) !== lower(row.email)) {
          return {
            status: 403,
            error: 'email_mismatch',
            message: `This invitation is for ${row.email}. Sign in with that address to accept it.`,
          };
        }

        if (!user.name.trim() && !name && !membership) {
          return { status: 400, error: 'name_required', message: 'Add your name, as teammates will see it.' };
        }

        const next = invitationTransition(state, 'accept');
        if (!next)
          return { status: 409, error: 'not_pending', message: 'This invitation can no longer be used.' };
        await tx.update(invitations).set({ status: next }).where(eq(invitations.id, id));
        // Only an account without a name gets one here; changing a name is not this route's job.
        if (name && !user.name.trim()) {
          await tx.update(users).set({ name }).where(eq(users.id, user.userId));
        }
        if (!membership) {
          await tx.insert(members).values({
            id: `mem_${randomUUID().slice(0, 12)}`,
            organizationId: found.tenantId,
            userId: user.userId,
            role,
          });
        }
        await tx
          .update(sessions)
          .set({ activeOrganizationId: found.tenantId })
          .where(eq(sessions.id, user.sessionId));
        await appendAuditEvent(tx, {
          tenantId: found.tenantId,
          action: 'team.joined',
          actorKind: 'user',
          actorUserId: user.userId,
          metadata: { invitationId: id, role },
        });
        return { role };
      },
    );
    if ('status' in outcome) return refuse(c, outcome);
    return c.json({ joined: true, role: outcome.role });
  });

  const changeMember = async (c: Context<{ Variables: AppVariables }>, to: TenantRole | null) => {
    const authCtx = sessionAuth(c);
    const memberId = c.req.param('memberId') ?? '';
    const refusal = await withTenant(runtime.db, authCtx.tenantId, async (tx): Promise<Refusal | null> => {
      const ownerCount = await lockedOwnerCount(tx, authCtx.tenantId);
      const [target] = await tx
        .select({ role: members.role, userId: members.userId })
        .from(members)
        .where(and(eq(members.id, memberId), eq(members.organizationId, authCtx.tenantId)))
        .for('update');
      if (!target) return { status: 404, error: 'not_found', message: 'No such member.' };
      const from = target.role as TenantRole;
      if (to === from) return null;
      const check = checkMemberChange({ actorRole: authCtx.role, from, to, ownerCount });
      if (!check.ok) {
        return { status: check.code === 'owner_only' ? 403 : 409, error: check.code, message: check.message };
      }
      if (to) {
        await tx.update(members).set({ role: to }).where(eq(members.id, memberId));
      } else {
        await tx.delete(members).where(eq(members.id, memberId));
      }
      // Invitations they sent that they could no longer send go with the access that sent them.
      const sentByThem = await tx
        .select({ id: invitations.id, role: invitations.role })
        .from(invitations)
        .where(
          and(
            eq(invitations.organizationId, authCtx.tenantId),
            eq(invitations.inviterId, target.userId),
            eq(invitations.status, 'pending'),
          ),
        )
        .for('update');
      const withdrawn = sentByThem.filter((inv) => !to || !canGrantRole(to, inv.role as TenantRole));
      for (const inv of withdrawn) {
        await tx
          .update(invitations)
          .set({ status: invitationTransition('pending', 'revoke') ?? 'revoked' })
          .where(eq(invitations.id, inv.id));
      }
      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        action: to ? 'team.role_changed' : 'team.member_removed',
        actorKind: 'user',
        actorUserId: authCtx.userId,
        metadata: {
          memberId,
          userId: target.userId,
          from,
          to,
          withdrawnInvitations: withdrawn.map((i) => i.id),
        },
      });
      return null;
    });
    return refusal ? refuse(c, refusal) : c.json({ ok: true });
  };

  app.patch(
    '/api/v1/team/members/:memberId',
    guard({ sessionOnly: true, roles: ADMIN_ROLES, stepUp: true }),
    async (c) => {
      const body = RoleBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) {
        return refuse(c, { status: 400, error: 'validation_error', message: 'Choose a role.' });
      }
      return changeMember(c, body.data.role);
    },
  );

  app.delete(
    '/api/v1/team/members/:memberId',
    guard({ sessionOnly: true, roles: ADMIN_ROLES, stepUp: true }),
    (c) => changeMember(c, null),
  );
}
