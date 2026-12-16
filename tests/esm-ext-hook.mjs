import path from 'node:path';

/** node --test가 확장자 없는 상대 import를 읽도록 .js를 붙인다. */
export async function resolve(specifier, context, nextResolve) {
  // Match the Next.js server entry and dotted relative names used by API routes.
  if (specifier === 'next/server') return nextResolve('next/server.js', context);
  const ext = path.extname(specifier);
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && (!ext || ext === '.constants')) {
    return nextResolve(`${specifier}.js`, context);
  }
  return nextResolve(specifier, context);
}
