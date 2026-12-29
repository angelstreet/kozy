// Stands in for the modules that have nothing to do in a browser: fs, path, @clerk/backend, @hono/node-server.
export default {
  existsSync: () => false,
  mkdirSync: () => {},
  readFileSync: () => '',
  join: (...parts: string[]) => parts.join('/'),
};

export const verifyToken = async () => { throw new Error('No sign-in in the demo'); };
export const serve = () => {};
