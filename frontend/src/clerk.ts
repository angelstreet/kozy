import { enterFromAddress, isDemo } from '@/demo/mode';

// First, because the demo has its own sign-in and everything below asks which one is in use.
enterFromAddress();

/** Accounts are Clerk's: true online, false in a local install without a key and in the demo. */
export const clerkEnabled = !!import.meta.env.VITE_CLERK_PUBLISHABLE_KEY && !isDemo();
