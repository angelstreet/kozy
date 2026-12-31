import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import path from 'path';
import type { Plugin } from 'vite';

function git(...args: string[]) {
  try {
    return execFileSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return ''; // a copy without its git history
  }
}

/** The last number is the latest merged pull request, so that every merge gives a new version with nothing to edit.
 *  The first two come from the root package.json. */
export function versionLabel(packageVersion: string, subjects: string[]) {
  const [major, minor, patch] = packageVersion.split('.');
  const merged = subjects.map((s) => Number(s.match(/^Merge pull request #(\d+)|\(#(\d+)\)$/)?.slice(1).find(Boolean) ?? 0));
  return `${major}.${minor}.${Math.max(0, ...merged) || patch}`;
}

/** Writes this build's version in the app, and in version.json for the apps already installed (src/lib/appVersion.ts). */
export const appVersion = (): Plugin => {
  const packageVersion = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8')).version;
  const version = {
    id: process.env.VERCEL_GIT_COMMIT_SHA || git('rev-parse', 'HEAD') || new Date().toISOString(),
    label: versionLabel(packageVersion, git('log', '--first-parent', '-30', '--format=%s').split('\n')),
  };
  return {
    name: 'kozy-app-version',
    config: () => ({ define: { __APP_VERSION__: JSON.stringify(version) } }),
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(version) });
    },
  };
};
