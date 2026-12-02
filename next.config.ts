import type {NextConfig} from 'next';

const config: NextConfig = {
  basePath: process.env.NEXT_PUBLIC_BUDDEE_BASE_PATH ?? '',
  async headers() {
    return [{
      source: '/voice/v1/:asset',
      headers: [{key: 'Cache-Control', value: 'public, max-age=604800, immutable'}],
    }];
  },
  output: process.env.NEXT_STANDALONE === '1' ? 'standalone' : undefined,
};

export default config;
