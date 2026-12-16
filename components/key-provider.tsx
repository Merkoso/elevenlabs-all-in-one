'use client';

import React from 'react';
import { toast } from 'sonner';

import type { Result } from '@/types';

type KeyContextValue = [revision: string | null, setKey: (key: string | null) => Promise<boolean>];
const KeyContext = React.createContext<KeyContextValue | undefined>(undefined);

const options: RequestInit = { cache: 'no-store', credentials: 'same-origin', redirect: 'error' };

export function KeyProvider({ children }: { children: React.ReactNode }) {
  // Avoid decrypting a cookie in the RSC tree. The development Flight protocol may expose
  // intermediate promises even if only a boolean or revision reaches the component's props.
  const [revision, setRevision] = React.useState<string | null>(null);
  const channel = React.useRef<BroadcastChannel | null>(null);
  const sequence = React.useRef(0);

  const refresh = React.useCallback(async () => {
    const id = ++sequence.current;
    const response = await fetch('/api/session', options);
    if (!response.ok) throw new Error();
    const status: { revision: string | null } = await response.json();
    if (sequence.current === id) setRevision(status.revision);
    return status.revision;
  }, []);

  React.useEffect(() => {
    const check = () => { void refresh().catch(() => undefined); };
    check();
    window.addEventListener('focus', check);
    try {
      const changes = new BroadcastChannel('workbench-key-changes');
      channel.current = changes;
      changes.onmessage = check;
    } catch {
      // The window focus listener covers browsers without cross-tab messaging.
    }
    return () => {
      window.removeEventListener('focus', check);
      channel.current?.close();
      channel.current = null;
    };
  }, [refresh]);

  const setKey = React.useCallback(async (key: string | null) => {
    try {
      if (!window.isSecureContext) {
        toast.error('Use HTTPS or localhost to manage an API key.');
        return false;
      }
      const response = await fetch('/api/session', {
        ...options,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }),
      });
      const result: Result<string | null> = await response.json();
      if (!result.ok) {
        toast.error(result.error);
        return false;
      }
      // A successful POST alone doesn't mean the browser accepted the HttpOnly cookie.
      if ((await refresh()) !== result.value) {
        toast.error('The key change could not be verified. Check HTTPS, cookies and other tabs.');
        return false;
      }
      channel.current?.postMessage('changed');
      return true;
    } catch {
      toast.error('Could not confirm the key change. Reload to check your session.');
      return false;
    }
  }, [refresh]);

  return <KeyContext.Provider value={[revision, setKey]}>{children}</KeyContext.Provider>;
}

export function useKey() {
  const context = React.useContext(KeyContext);
  if (!context) throw new Error('useKey must be used within a KeyProvider');
  return context;
}
