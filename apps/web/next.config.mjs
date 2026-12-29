import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
export default {
  turbopack: { root },
  outputFileTracingRoot: root,
  async redirects() {
    return [{ source: '/clea', destination: '/', permanent: false }];
  }
};
