import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // NEXT_DIST_DIR lets a second build (for example a rehearsal on other ports) run beside `next dev`
  // without overwriting its .next folder. Default: .next
  distDir: process.env.NEXT_DIST_DIR || '.next',
};

export default nextConfig;
