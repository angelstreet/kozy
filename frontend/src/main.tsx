import React from 'react';
import ReactDOM from 'react-dom/client';
import { clerkEnabled } from './clerk';
import App from './App';
import { isDemo, leaveDemo } from './demo/mode';
import { startUpdateChecks } from './lib/appVersion';
import './index.css';

const root = ReactDOM.createRoot(document.getElementById('root')!);
const show = (page: React.ReactNode) => root.render(<React.StrictMode>{page}</React.StrictMode>);
const fr = localStorage.getItem('kozy_lang') === 'fr';

const waiting = (
  <div className="min-h-screen flex flex-col gap-4 items-center justify-center bg-page text-muted text-sm">
    <div className="animate-spin rounded-full h-8 w-8 border-2 border-line border-t-accent" />
    {fr ? 'Préparation de la démo…' : 'Preparing the demo…'}
  </div>
);
const failed = (
  <div className="min-h-screen flex flex-col gap-4 items-center justify-center bg-page text-ink text-sm p-4 text-center">
    <p>{fr ? 'La démo n’a pas pu démarrer. Rechargez la page pour réessayer.' : 'The demo could not start. Reload the page to try again.'}</p>
    <button className="btn-secondary" onClick={leaveDemo}>{fr ? 'Quitter la démo' : 'Leave the demo'}</button>
  </div>
);

// Older versions kept API answers here, whoever was signed in. lib/dataCache.ts replaces it.
if ('caches' in window) caches.delete('api-cache').catch(() => {});

async function render() {
  if (isDemo()) {
    show(waiting);
    try {
      await (await import('./demo/server')).startDemo();
      show(<App />);
    } catch (e) {
      console.error(e);
      show(failed);
    }
  } else if (clerkEnabled) {
    const { ClerkProvider } = await import('@clerk/clerk-react');
    const { default: ClerkTokenProvider } = await import('./components/ClerkTokenProvider');
    show(
      <ClerkProvider publishableKey={import.meta.env.VITE_CLERK_PUBLISHABLE_KEY} afterSignOutUrl={import.meta.env.BASE_URL}>
        <ClerkTokenProvider>
          <App />
        </ClerkTokenProvider>
      </ClerkProvider>
    );
  } else {
    show(<App />);
  }
}

render();
if (import.meta.env.PROD) startUpdateChecks();
