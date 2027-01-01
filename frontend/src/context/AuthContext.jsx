import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  supabase,
  isSupabaseConfigured,
  signInWithEmail,
  signUpWithEmail,
  signOutUser,
  sendPasswordResetEmail,
  updateUserPassword
} from '../lib/supabase';

const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'signup'
  const [activePortalTab, setActivePortalTab] = useState('consumer'); // 'consumer' | 'officer'
  const [passwordRecovery, setPasswordRecovery] = useState(false);

  const loadUserProfile = useCallback(async (authUser) => {
    if (!supabase || !authUser?.id) {
      setProfile(null);
      return;
    }
    try {
      const { data } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', authUser.id)
        .maybeSingle();
      if (data) {
        setProfile(data);
      } else {
        setProfile(null);
      }
    } catch {
      setProfile(null);
    }
  }, []);

  useEffect(() => {
    let subscription = null;

    async function initAuth() {
      // Remove legacy unauthenticated/demo caches
      localStorage.removeItem('labellens_demo_user');
      localStorage.removeItem('labellens_registered_users');

      if (!isSupabaseConfigured || !supabase) {
        setLoading(false);
        return;
      }

      try {
        const { data: { session: currentSession } } = await supabase.auth.getSession();
        if (currentSession?.user) {
          setSession(currentSession);
          setUser(currentSession.user);
          await loadUserProfile(currentSession.user);
        } else {
          setSession(null);
          setUser(null);
          setProfile(null);
          localStorage.removeItem('labellens_auth_user');
        }

        const authListener = supabase.auth.onAuthStateChange((event, nextSession) => {
          if (event === 'PASSWORD_RECOVERY') {
            setPasswordRecovery(true);
          }
          if (nextSession?.user) {
            setSession(nextSession);
            setUser(nextSession.user);
            loadUserProfile(nextSession.user);
          } else if (event === 'SIGNED_OUT') {
            setSession(null);
            setUser(null);
            setProfile(null);
            setPasswordRecovery(false);
            localStorage.removeItem('labellens_auth_user');
          }
        });
        subscription = authListener.data.subscription;
      } catch (err) {
        console.warn('Supabase auth initialization warning:', err);
      } finally {
        setLoading(false);
      }
    }

    initAuth();
    return () => {
      if (subscription) subscription.unsubscribe();
    };
  }, [loadUserProfile]);

  // Authoritative role from database profile first, then user metadata
  const rawRole = (profile?.role || user?.user_metadata?.role || '').toLowerCase();
  const isOfficer =
    Boolean(user) &&
    (rawRole.includes('officer') || rawRole.includes('auditor') || rawRole.includes('inspector') || rawRole.includes('admin'));
  const isConsumer = !isOfficer;
  const role = isOfficer ? 'officer' : user ? 'consumer' : 'guest';

  const login = async (email, password) => {
    const res = await signInWithEmail(email, password);
    if (!res.error && res.data?.session && res.data?.user) {
      setSession(res.data.session);
      setUser(res.data.user);
      await loadUserProfile(res.data.user);
      setAuthModalOpen(false);
    }
    return res;
  };

  const signup = async (email, password, fullName, organization, userRole) => {
    const res = await signUpWithEmail(email, password, fullName, organization, userRole);
    if (!res.error && res.data?.session && res.data?.user) {
      setSession(res.data.session);
      setUser(res.data.user);
      await loadUserProfile(res.data.user);
      setAuthModalOpen(false);
    }
    return res;
  };

  const resetPassword = async (email) => sendPasswordResetEmail(email);

  const updatePassword = async (newPassword) => {
    const res = await updateUserPassword(newPassword);
    if (!res.error) {
      setPasswordRecovery(false);
    }
    return res;
  };

  const logout = async () => {
    await signOutUser();
    setUser(null);
    setSession(null);
    setProfile(null);
    setPasswordRecovery(false);
  };

  const openAuth = (mode = 'login', portal = 'consumer') => {
    setAuthMode(mode);
    setActivePortalTab(portal);
    setAuthModalOpen(true);
  };

  const value = {
    user,
    session,
    profile,
    accessToken: session?.access_token || null,
    refreshProfile: () => loadUserProfile(user),
    role,
    isOfficer,
    isConsumer,
    loading,
    isSupabaseConfigured,
    passwordRecovery,
    authModalOpen,
    authMode,
    activePortalTab,
    setActivePortalTab,
    setAuthModalOpen,
    setAuthMode,
    openAuth,
    login,
    signup,
    resetPassword,
    updatePassword,
    logout
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
