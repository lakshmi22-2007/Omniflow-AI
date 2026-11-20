import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut as firebaseSignOut, type User } from 'firebase/auth';
import { apiRequest } from '../lib/api';
import { auth, googleAuthProvider } from '../lib/firebase';

export interface TenantMembershipSummary {
  membershipId: string;
  tenantId: string;
  branchId: string | null;
  role: string;
  status: string;
  organizationName: string;
  slug: string;
  industry: 'grocery' | 'clinic' | 'hybrid';
  gstin: string | null;
  planTier: string;
  orgStatus: string;
}

export interface SessionUser {
  id: string;
  firebaseUid: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  preferredLocale: string;
  isSuperAdmin: boolean;
}

export interface RoleDef {
  id: string;
  label: string;
  labelTa: string;
  domain: 'platform' | 'grocery' | 'clinic';
  description: string;
  permissions: string[];
}

interface AuthSessionResponse {
  user: SessionUser;
  memberships: TenantMembershipSummary[];
  roleDefinitions: Record<string, RoleDef>;
}

interface AuthContextValue {
  firebaseUser: User | null;
  sessionUser: SessionUser | null;
  memberships: TenantMembershipSummary[];
  roleDefinitions: Record<string, RoleDef>;
  activeTenantId: string | null;
  activeMembership: TenantMembershipSummary | null;
  previewRole: string | null;
  loading: boolean;
  authError: string | null;
  setActiveTenantId: (id: string) => void;
  setPreviewRole: (role: string | null) => void;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [memberships, setMemberships] = useState<TenantMembershipSummary[]>([]);
  const [roleDefinitions, setRoleDefinitions] = useState<Record<string, RoleDef>>({});
  const [activeTenantId, setActiveTenantIdState] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem('omniflow-active-tenant');
  });
  const [previewRole, setPreviewRole] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const loadBackendSession = useCallback(async () => {
    try {
      setAuthError(null);
      const data = await apiRequest<AuthSessionResponse>('/api/auth/me');
      setSessionUser(data.user);
      setMemberships(data.memberships);
      setRoleDefinitions(data.roleDefinitions);

      setActiveTenantIdState((current) => {
        if (current && data.memberships.some((m) => m.tenantId === current)) {
          return current;
        }
        const first = data.memberships[0]?.tenantId ?? null;
        if (first) {
          window.localStorage.setItem('omniflow-active-tenant', first);
        }
        return first;
      });
    } catch (error) {
      console.error('Backend session sync error:', error);
      setAuthError(error instanceof Error ? error.message : 'Unable to synchronize session.');
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        await loadBackendSession();
      } else {
        setSessionUser(null);
        setMemberships([]);
        setActiveTenantIdState(null);
      }
      setLoading(false);
    });
    return () => unsub();
  }, [loadBackendSession]);

  const setActiveTenantId = (id: string) => {
    setActiveTenantIdState(id);
    setPreviewRole(null);
    window.localStorage.setItem('omniflow-active-tenant', id);
  };

  const signInWithGoogle = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Google sign-in was cancelled or blocked.';
      setAuthError(message);
      throw error;
    }
  };

  const signOut = async () => {
    await firebaseSignOut(auth);
    window.localStorage.removeItem('omniflow-active-tenant');
    setSessionUser(null);
    setMemberships([]);
    setActiveTenantIdState(null);
  };

  const activeMembership = memberships.find((m) => m.tenantId === activeTenantId) ?? memberships[0] ?? null;

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        sessionUser,
        memberships,
        roleDefinitions,
        activeTenantId: activeMembership?.tenantId ?? null,
        activeMembership,
        previewRole,
        loading,
        authError,
        setActiveTenantId,
        setPreviewRole,
        signInWithGoogle,
        signOut,
        refreshSession: loadBackendSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
