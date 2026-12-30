// Stands in for the modules that have nothing to do in a browser: fs, path, @clerk/backend, @hono/node-server, web-push.
export default {
  existsSync: () => false,
  mkdirSync: () => {},
  readFileSync: () => '',
  join: (...parts: string[]) => parts.join('/'),
};

export const existsSync = () => false;
export const readFileSync = () => '';

export const verifyToken = async () => { throw new Error('No sign-in in the demo'); };
export const createClerkClient = () => { throw new Error('No sign-in in the demo'); };
export const serve = () => {};
export const generateVAPIDKeys = () => ({ publicKey: '', privateKey: '' });
export const sendNotification = async () => { throw new Error('No notifications in the demo'); };
