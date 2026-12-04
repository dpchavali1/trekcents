// The human check's return link (monisplit://turnstile?token=...) also reaches the router on Android. humanCheck.ts reads
// the token from the browser session; this route only keeps the router from treating the link as an unmatched page: it
// steps straight back to the screen the person was on (their sign-in form), or home if the app was restarted meanwhile.
import { router } from 'expo-router';
import { useEffect } from 'react';

export default function TurnstileReturn() {
  useEffect(() => { if (router.canGoBack()) router.back(); else router.replace('/'); }, []);
  return null;
}
