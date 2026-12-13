"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { UserPublic } from "@/types/auth";
import {
  ApiClientError,
  changePassword as apiChangePassword,
  getMe,
  login as apiLogin,
  logout as apiLogout,
  setCsrfToken,
  signup as apiSignup,
  updateProfile as apiUpdateProfile,
} from "@/lib/api";
import { setStoredDisplayName } from "@/lib/storage";

interface AuthContextValue {
  user: UserPublic | null;
  isAuthenticated: boolean;
  loading: boolean;
  authVersion: number;
  notifyMeetingsChanged: () => void;
  refreshUser: () => Promise<UserPublic | null>;
  signIn: (email: string, password: string) => Promise<UserPublic>;
  signUp: (name: string, email: string, password: string) => Promise<UserPublic>;
  signOut: () => Promise<void>;
  updateName: (name: string) => Promise<UserPublic>;
  changeAccountPassword: (currentPassword: string, newPassword: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserPublic | null>(null);
  const [loading, setLoading] = useState(true);
  const [authVersion, setAuthVersion] = useState(0);

  const notifyMeetingsChanged = useCallback(() => {
    setAuthVersion((v) => v + 1);
  }, []);

  const refreshUser = useCallback(async (): Promise<UserPublic | null> => {
    try {
      const res = await getMe();
      setUser(res.user);
      setStoredDisplayName(res.user.name);
      return res.user;
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        setCsrfToken(null);
        setUser(null);
        return null;
      }
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const signIn = useCallback(async (email: string, password: string): Promise<UserPublic> => {
    const res = await apiLogin({ email, password });
    setUser(res.user);
    setStoredDisplayName(res.user.name);
    setAuthVersion((v) => v + 1);
    return res.user;
  }, []);

  const signUp = useCallback(
    async (name: string, email: string, password: string): Promise<UserPublic> => {
      const res = await apiSignup({ name, email, password });
      setUser(res.user);
      setStoredDisplayName(res.user.name);
      setAuthVersion((v) => v + 1);
      return res.user;
    },
    []
  );

  const signOut = useCallback(async (): Promise<void> => {
    try {
      await apiLogout();
    } finally {
      setCsrfToken(null);
      setUser(null);
      setAuthVersion((v) => v + 1);
    }
  }, []);

  const updateName = useCallback(async (name: string): Promise<UserPublic> => {
    const res = await apiUpdateProfile({ name });
    setUser(res.user);
    setStoredDisplayName(res.user.name);
    return res.user;
  }, []);

  const changeAccountPassword = useCallback(
    async (currentPassword: string, newPassword: string): Promise<void> => {
      const res = await apiChangePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setUser(res.user);
    },
    []
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      loading,
      authVersion,
      notifyMeetingsChanged,
      refreshUser,
      signIn,
      signUp,
      signOut,
      updateName,
      changeAccountPassword,
    }),
    [
      user,
      loading,
      authVersion,
      notifyMeetingsChanged,
      refreshUser,
      signIn,
      signUp,
      signOut,
      updateName,
      changeAccountPassword,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

const GUEST_FALLBACK_AUTH: AuthContextValue = {
  user: null,
  isAuthenticated: false,
  loading: false,
  authVersion: 0,
  notifyMeetingsChanged: () => {},
  refreshUser: async () => null,
  signIn: async () => {
    throw new Error("AuthProvider is required to sign in.");
  },
  signUp: async () => {
    throw new Error("AuthProvider is required to sign up.");
  },
  signOut: async () => {},
  updateName: async () => {
    throw new Error("AuthProvider is required to update profile.");
  },
  changeAccountPassword: async () => {
    throw new Error("AuthProvider is required to change password.");
  },
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  return ctx ?? GUEST_FALLBACK_AUTH;
}
