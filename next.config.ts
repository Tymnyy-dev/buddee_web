import type {NextConfig} from 'next';

const config: NextConfig = {
  basePath: process.env.NEXT_PUBLIC_BUDDEE_BASE_PATH ?? '',
  async headers() {
    return [{
      source: '/voice/v1/:asset((?!models\\.json$).*)',
      headers: [{key: 'Cache-Control', value: 'public, max-age=604800, immutable'}],
    }, {
      // The list of installed models changes whenever the assets are rebuilt.
      source: '/voice/v1/models.json',
      headers: [{key: 'Cache-Control', value: 'no-cache'}],
    }];
  },
  output: process.env.NEXT_STANDALONE === '1' ? 'standalone' : undefined,
};

export default config;
