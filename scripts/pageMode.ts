// The arguments of `vite build` for the page this checkout builds: the page
// with parts where its entry (src/web/main.tsx) is here, otherwise Canvas's
// (--mode canvas), as the public tree has no entry for the other. The
// check-new-* scripts build the page to look at its bundle.

import { existsSync } from 'node:fs';
import path from 'node:path';

export function pageMode(checkout: string): string[] {
  return existsSync(path.join(checkout, 'src/web/main.tsx')) ? [] : ['--mode', 'canvas'];
}
