"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { supabase } from "@/lib/supabaseClient";
import { INCORRECT_CURRENT_PASSWORD_MESSAGE } from "@/lib/auth-errors";
import { Session } from "@supabase/supabase-js";

export type AuthUser = {
  name: string;
};

export type AuthSignupResult = {
  error: string | null;
};

export type AuthLoginResult = {
  error: string | null;
};

export type AuthDeleteAccountResult = {
  error: string | null;
};

export type AuthPasswordResetResult = {
  error: string | null;
};

export type AuthUpdatePasswordResult = {
  error: string | null;
};

type AuthContextValue = {
  session: Session | null;
  userId: string | null;
  isLoggedIn: boolean;
  /** True until the initial getSession() call resolves — use to avoid flash of unauthenticated UI. */
  isAuthLoading: boolean;
  login: (email: string, password: string) => Promise<AuthLoginResult>;
  signup: (
    name: string,
    email: string,
    password: string
  ) => Promise<AuthSignupResult>;
  logout: () => void;
  deleteAccount: () => Promise<AuthDeleteAccountResult>;
  requestPasswordReset: (email: string) => Promise<AuthPasswordResetResult>;
  updatePassword: (password: string) => Promise<AuthUpdatePasswordResult>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<AuthUpdatePasswordResult>;
  currentUser: AuthUser | null;
};

const defaultAuthContext: AuthContextValue = {
  session: null,
  userId: null,
  isLoggedIn: false,
  isAuthLoading: true,
  login: async () => ({ error: null }),
  signup: async () => ({ error: null }),
  logout: () => {},
  deleteAccount: async () => ({ error: null }),
  requestPasswordReset: async () => ({ error: null }),
  updatePassword: async () => ({ error: null }),
  changePassword: async () => ({ error: "No se pudo verificar tu sesión." }),
  currentUser: null,
};

const AuthContext = createContext<AuthContextValue>(defaultAuthContext);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  useEffect(() => {

    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setIsAuthLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
      setIsAuthLoading(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  const login = useCallback(
    async (email: string, password: string): Promise<AuthLoginResult> => {

      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        return { error: error.message };
      }

      if (data.session) {
        setSession(data.session);
      }

      return { error: null };
    },
    []
  );

  const signup = useCallback(
    async (name: string, email: string, password: string): Promise<AuthSignupResult> => {

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { nombre: name.trim() },
          emailRedirectTo: `${window.location.origin}/profile`,
        },
      });

      if (error) {
        return { error: error.message };
      }

      if (data.session) {
        setSession(data.session);
      }

      return { error: null };
    },
    []
  );

  const logout = useCallback(() => {
    void supabase.auth.signOut();
  }, []);

  const deleteAccount = useCallback(async (): Promise<AuthDeleteAccountResult> => {

    const { error } = await supabase.rpc("delete_own_account");

    if (error) {
      return { error: error.message };
    }

    await supabase.auth.signOut();
    setSession(null);

    return { error: null };
  }, []);

  const requestPasswordReset = useCallback(
    async (email: string): Promise<AuthPasswordResetResult> => {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/reset-password`,
      });

      if (error) {
        return { error: error.message };
      }

      return { error: null };
    },
    []
  );

  const updatePassword = useCallback(
    async (password: string): Promise<AuthUpdatePasswordResult> => {
      const { error } = await supabase.auth.updateUser({ password });

      if (error) {
        return { error: error.message };
      }

      return { error: null };
    },
    []
  );

  const userId = session?.user.id;
  const userEmail = session?.user.email;

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string): Promise<AuthUpdatePasswordResult> => {
      const sessionError = "Tu sesión cambió o caducó. Vuelve a iniciar sesión e inténtalo de nuevo.";
      const active = await supabase.auth.getSession();
      if (!userEmail || !userId || active.error || active.data.session?.user.id !== userId) {
        return { error: sessionError };
      }

      // Check the current credential even on projects where Auth does not require it.
      const { data, error } = await supabase.auth.signInWithPassword({
        email: userEmail,
        password: currentPassword,
      });
      if (error) {
        return {
          error: error.code === "invalid_credentials" ? INCORRECT_CURRENT_PASSWORD_MESSAGE : error.message,
        };
      }
      if (!data.session || data.session.user.id !== userId) {
        return { error: sessionError };
      }

      const verified = await supabase.auth.getSession();
      if (verified.error || verified.data.session?.user.id !== userId) {
        return { error: sessionError };
      }

      const update = await supabase.auth.updateUser({
        password: newPassword,
        current_password: currentPassword,
      });
      return { error: update.error?.message ?? null };
    },
    [userId, userEmail]
  );

  const value = useMemo<AuthContextValue>(() => {
    const currentUser = session
      ? {
          name:
            (session.user.user_metadata?.nombre as string | undefined) ??
            session.user.email ??
            "User",
        }
      : null;

    return {
      session,
      userId: session?.user?.id ?? null,
      isLoggedIn: !!session,
      isAuthLoading,
      login,
      signup,
      logout,
      deleteAccount,
      requestPasswordReset,
      updatePassword,
      changePassword,
      currentUser,
    };
  }, [
    session,
    isAuthLoading,
    login,
    signup,
    logout,
    deleteAccount,
    requestPasswordReset,
    updatePassword,
    changePassword,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => useContext(AuthContext);
