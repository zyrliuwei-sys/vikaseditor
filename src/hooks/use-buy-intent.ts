import { useEffect, useState } from 'react';

/**
 * `?buy=<value>` marks a visitor who pressed a buy button, was sent to sign in
 * and has just come back: the page reopens the payment dialog for them. It only
 * opens the dialog; the visitor still confirms the payment there.
 */
export function useBuyIntent() {
  const [intent, setIntent] = useState<string | null>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    const value = url.searchParams.get('buy');
    if (!value) return;
    setIntent(value);
    // Remove it, so a reload or shared link does not reopen the dialog.
    url.searchParams.delete('buy');
    window.history.replaceState(window.history.state, '', url);
  }, []);
  return [intent, () => setIntent(null)] as const;
}
