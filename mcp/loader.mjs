/**
 * ESM resolve hook for the compiled engine output.
 *
 * The engine uses extensionless relative imports (`./config`), which bundlers
 * resolve but Node's ESM loader does not. This hook appends `.js` when the
 * specifier has no extension and the compiled file exists. It uses only Node
 * built-ins, so the server still has no third-party dependencies.
 */

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HAS_EXTENSION = /\.[cm]?[jt]s$/;

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && !HAS_EXTENSION.test(specifier) && context.parentURL) {
    const candidate = new URL(`${specifier}.js`, context.parentURL);
    if (existsSync(fileURLToPath(candidate))) {
      return nextResolve(`${specifier}.js`, context);
    }
  }
  return nextResolve(specifier, context);
}
