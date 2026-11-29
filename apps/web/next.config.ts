import type { NextConfig } from 'next';
import { resolve } from 'node:path';
import { portfolioMode } from './portfolio-mode';

const root = resolve(process.cwd(), '../..');

const config: NextConfig = {
  poweredByHeader: false,
  agentRules: false,
  outputFileTracingRoot: root,
  turbopack: { root },
  async rewrites() {
    if (portfolioMode) return [];
    return [{
      source: '/api/v1/:path*',
      destination: `${process.env.TASKLY_API_URL ?? 'http://127.0.0.1:4000'}/api/v1/:path*`,
    }];
  },
};

export default config;
