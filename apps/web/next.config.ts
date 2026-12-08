import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  transpilePackages: [
    '@meufinanceiro/shared-types',
    '@meufinanceiro/validation',
    '@meufinanceiro/design-tokens',
    '@meufinanceiro/money',
  ],
  devIndicators: false,
};

export default nextConfig;
