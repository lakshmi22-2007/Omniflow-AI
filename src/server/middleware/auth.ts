import type { NextFunction, Request, Response } from 'express';
import { and, eq } from 'drizzle-orm';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { db } from '../../db/index.ts';
import { auditLogs, organizations, tenantMemberships, users } from '../../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { hasPermission } from '../lib/rbac.ts';

export interface DbUser {
  id: string;
  firebaseUid: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  preferredLocale: string;
  isSuperAdmin: boolean;
}

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  dbUser?: DbUser;
  tenantContext?: {
    tenantId: string;
    role: string;
    branchId: string | null;
    organizationName: string;
    industry: string;
  };
}

export async function getOrCreateUser(decoded: DecodedIdToken): Promise<DbUser> {
  try {
    const email = decoded.email ?? `${decoded.uid}@omniflow.local`;
    const fullName = decoded.name ?? email.split('@')[0] ?? 'OmniFlow User';
    const avatarUrl = decoded.picture ?? null;

    const result = await db
      .insert(users)
      .values({
        firebaseUid: decoded.uid,
        email,
        fullName,
        avatarUrl,
      })
      .onConflictDoUpdate({
        target: users.firebaseUid,
        set: {
          email,
          fullName,
          avatarUrl,
          updatedAt: new Date(),
        },
      })
      .returning({
        id: users.id,
        firebaseUid: users.firebaseUid,
        email: users.email,
        fullName: users.fullName,
        avatarUrl: users.avatarUrl,
        preferredLocale: users.preferredLocale,
        isSuperAdmin: users.isSuperAdmin,
      });

    return result[0];
  } catch (error) {
    console.error('Failed to sync user to PostgreSQL:', error);
    throw new Error('Unable to synchronize authenticated user profile.', { cause: error });
  }
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing bearer token.' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decoded;
    req.dbUser = await getOrCreateUser(decoded);
    return next();
  } catch (error) {
    console.error('Token verification failed:', error);
    return res.status(401).json({ error: 'Unauthorized: Invalid or expired session token.' });
  }
};

export const requireTenant = (requiredPermission?: string) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    const tenantId = (req.headers['x-tenant-id'] as string) || (req.query.tenantId as string);
    if (!tenantId) {
      return res.status(400).json({ error: 'Missing X-Tenant-Id header for tenant isolation.' });
    }
    if (!req.dbUser) {
      return res.status(401).json({ error: 'Unauthorized session.' });
    }

    try {
      const membershipRows = await db
        .select({
          role: tenantMemberships.role,
          branchId: tenantMemberships.branchId,
          status: tenantMemberships.status,
          orgName: organizations.name,
          industry: organizations.industry,
        })
        .from(tenantMemberships)
        .innerJoin(organizations, eq(tenantMemberships.tenantId, organizations.id))
        .where(
          and(
            eq(tenantMemberships.tenantId, tenantId),
            eq(tenantMemberships.userId, req.dbUser.id),
            eq(tenantMemberships.status, 'active')
          )
        )
        .limit(1);

      if (!membershipRows.length) {
        return res.status(403).json({
          error: 'Forbidden: Active membership required for the requested organization.',
        });
      }

      const membership = membershipRows[0];
      if (requiredPermission && !hasPermission(membership.role, requiredPermission)) {
        return res.status(403).json({
          error: `Forbidden: Role "${membership.role}" lacks required permission "${requiredPermission}".`,
        });
      }

      req.tenantContext = {
        tenantId,
        role: membership.role,
        branchId: membership.branchId,
        organizationName: membership.orgName,
        industry: membership.industry,
      };
      return next();
    } catch (error) {
      console.error('Tenant authorization lookup failed:', error);
      return res.status(500).json({ error: 'Unable to verify tenant authorization.' });
    }
  };
};

export async function recordAuditLog(params: {
  tenantId: string | null;
  actorUserId: string | null;
  actorEmail: string;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
}) {
  try {
    await db.insert(auditLogs).values({
      tenantId: params.tenantId,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId ?? null,
      metadataJson: params.metadata ?? {},
    });
  } catch (error) {
    console.error('Audit log write failed:', error);
  }
}
