// src/app/auth/callback/page.tsx
'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/authStore';
import toast from 'react-hot-toast';

export default function AuthCallbackPage() {
  const router = useRouter();
  const { supabaseLogin } = useAuthStore();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let isSubscribed = true;

    const completeLogin = async (accessToken: string) => {
      if (!isSubscribed) return;
      const pendingRole = localStorage.getItem('lifelink_pending_role') || 'donor';
      localStorage.removeItem('lifelink_pending_role');
      await supabaseLogin(accessToken, pendingRole);
      toast.success('Successfully signed in with Google!');
      router.replace('/dashboard');
    };

    const processSession = async () => {
      try {
        if (!supabase) {
          throw new Error('Supabase client is not initialized. Check NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.');
        }

        const searchParams = new URLSearchParams(window.location.search);
        const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        const urlError = searchParams.get('error_description') || hashParams.get('error_description') || searchParams.get('error') || hashParams.get('error');
        if (urlError) {
          throw new Error(decodeURIComponent(urlError));
        }

        // Handle PKCE ?code=... flow if present
        const code = searchParams.get('code');
        if (code) {
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);
          if (error) throw error;
          if (data.session?.access_token) {
            await completeLogin(data.session.access_token);
            return;
          }
        }

        // Check active session (implicit / already exchanged)
        const { data: { session }, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;

        if (session?.access_token) {
          await completeLogin(session.access_token);
          return;
        }

        // Listen for session exchange event
        const { data: { subscription } } = supabase.auth.onAuthStateChange(async (_event, newSession) => {
          if (newSession?.access_token && isSubscribed) {
            try {
              await completeLogin(newSession.access_token);
            } catch (err: any) {
              setErrorMsg(err.response?.data?.error || err.message || 'Failed to sync with backend');
            }
          }
        });

        const timer = setTimeout(() => {
          subscription.unsubscribe();
          if (isSubscribed && !useAuthStore.getState().user) {
            toast.error('Google Sign-In timed out. Please try again.');
            router.replace('/login');
          }
        }, 8000);

        return () => {
          clearTimeout(timer);
          subscription.unsubscribe();
        };
      } catch (err: any) {
        if (isSubscribed) {
          const message = err.response?.data?.error || err.message || 'Google authentication failed';
          setErrorMsg(message);
          toast.error(message);
          setTimeout(() => router.replace('/login'), 3500);
        }
      }
    };

    processSession();

    return () => {
      isSubscribed = false;
    };
  }, [router, supabaseLogin]);

  return (
    <div className="min-h-screen bg-[#0a0a0f] flex flex-col items-center justify-center p-4">
      <div className="w-16 h-16 border-4 border-red-500 border-t-transparent rounded-full animate-spin mb-4" />
      <h2 className="text-xl font-semibold text-white">Completing Google Sign In...</h2>
      <p className="text-sm text-slate-400 mt-2">Connecting your account to LifeLink</p>
      {errorMsg && (
        <div className="text-sm text-red-400 mt-4 bg-red-950/40 p-3 rounded-lg border border-red-800 max-w-md text-center">
          {errorMsg}
        </div>
      )}
    </div>
  );
}
