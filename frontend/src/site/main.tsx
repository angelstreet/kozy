import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './site.css';

// The public booking website of one home. Its own page, apart from the Kozy app: no sign-in, no service worker, no Tailwind.
createRoot(document.getElementById('app')!).render(<StrictMode><App /></StrictMode>);
