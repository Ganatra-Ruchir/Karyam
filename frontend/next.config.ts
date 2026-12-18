/** @type {import('next').NextConfig} */
const nextConfig = {
  // typescript.ignoreBuildErrors was removed — type errors should fail the build.
  output: 'standalone',

  // Turbopack config (required for Next.js 15)
  turbopack: {},

  // Performance optimizations
  experimental: {
    optimizePackageImports: [
      'lucide-react',
      '@radix-ui/react-icons',
      'recharts',
      'framer-motion',
      'date-fns',
    ],
  },

  // Compress responses
  compress: true,

  // Disable source maps in production (faster builds, smaller bundles)
  productionBrowserSourceMaps: false,

  // Image optimization — remotePatterns is an allowlist; do NOT use hostname '**' which
  // accepts any HTTPS source and turns the optimizer into an open image proxy.
  images: (() => {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || '';
    let apiHost: string | undefined;
    let apiProtocol: 'http' | 'https' = 'https';
    try {
      if (apiUrl) {
        const u = new URL(apiUrl);
        apiHost = u.hostname;
        apiProtocol = u.protocol === 'http:' ? 'http' : 'https';
      }
    } catch { /* ignore malformed URL */ }

    const remotePatterns: Array<Record<string, string>> = [
      { protocol: 'http', hostname: 'localhost', port: '5000', pathname: '/api/avatars/**' },
    ];
    if (apiHost) {
      remotePatterns.push({ protocol: apiProtocol, hostname: apiHost, pathname: '/api/avatars/**' });
    }

    return {
      formats: ['image/webp', 'image/avif'],
      deviceSizes: [640, 750, 828, 1080, 1200, 1920],
      imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
      minimumCacheTTL: 3600,
      remotePatterns,
    };
  })(),

  // Bundle optimization
  webpack: (config: Record<string, any>, { dev, isServer }: { dev: boolean; isServer: boolean }) => {
    if (!dev && !isServer) {
      config.optimization.splitChunks = {
        chunks: 'all',
        maxInitialRequests: 25,
        minSize: 20000,
        cacheGroups: {
          // Separate heavy chart library
          recharts: {
            test: /[\\/]node_modules[\\/]recharts/,
            name: 'recharts',
            chunks: 'all',
            priority: 30,
          },
          // Separate animation library
          framerMotion: {
            test: /[\\/]node_modules[\\/]framer-motion/,
            name: 'framer-motion',
            chunks: 'all',
            priority: 25,
          },
          // All other vendor code
          vendor: {
            test: /[\\/]node_modules[\\/]/,
            name: 'vendors',
            chunks: 'all',
            priority: 10,
          },
        },
      };
    }
    return config;
  },

  env: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  },

  // The "employees" module was renamed to "teams" (Team is the canonical HR module).
  // Redirect old URLs so existing links/bookmarks don't 404.
  async redirects() {
    return [
      // "employees" module renamed to "teams" (Team is the canonical HR module).
      { source: '/dashboard/employees', destination: '/dashboard/teams', permanent: false },
      { source: '/dashboard/employees/:path*', destination: '/dashboard/teams/:path*', permanent: false },
      // CRUD routes normalized to entity/create and entity/[id]/edit.
      { source: '/dashboard/contacts/new', destination: '/dashboard/contacts/create', permanent: false },
      { source: '/dashboard/contacts/edit/:id', destination: '/dashboard/contacts/:id/edit', permanent: false },
      { source: '/dashboard/partners/new', destination: '/dashboard/partners/create', permanent: false },
      { source: '/dashboard/performance/:section(feedback|goals|pips|reviews)/new', destination: '/dashboard/performance/:section/create', permanent: false },
      { source: '/dashboard/employee-activity', destination: '/dashboard/my-activity', permanent: false },
      // "employee" detail route renamed to "team-member".
      { source: '/dashboard/employee', destination: '/dashboard/team-member', permanent: false },
      { source: '/dashboard/employee/:path*', destination: '/dashboard/team-member/:path*', permanent: false },
    ];
  },

  async rewrites() {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';
    return process.env.NODE_ENV === 'development'
      ? [
        {
          source: '/api/:path*',
          destination: `${apiUrl}/api/:path*`,
        },
      ]
      : [];
  },

  // Security and caching headers.
  async headers() {
    const isDev = process.env.NODE_ENV === 'development';
    const securityHeaders = [
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      // Geolocation is granted to this origin only. Attendance check-in reads a GPS
      // fix, and `geolocation=()` denied it to the page itself — the browser refused
      // the request before any prompt was shown, which is the "Permissions policy
      // violation" seen in the console. `(self)` still denies every embedded frame.
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
      { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload' },
    ];
    const rules = [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
      {
        source: '/uploads/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400' },
        ],
      },
    ];
    // In production, chunk filenames are content-hashed so `immutable` is safe.
    // In dev, Turbopack reuses the same chunk filename across rebuilds, so this header
    // pins the browser to stale JS and Ctrl+Shift+R can't recover it.
    if (!isDev) {
      rules.push({
        source: '/_next/static/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      });
    }
    return rules;
  },
};

module.exports = nextConfig;