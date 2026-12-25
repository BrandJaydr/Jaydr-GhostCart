import type { Metadata, Viewport } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import './globals.css';

import AuthProvider from './AuthProvider';
import { Providers } from './providers';
import { THEME_INIT_SCRIPT } from '@/components/layout/ThemeToggle';

export const metadata: Metadata = {
  title: {
    default: 'GhostCart',
    template: '%s · GhostCart',
  },
  description: 'Enterprise Reseller & Dropshipping Automation Platform',
  robots: {
    index: false, // Keep private during pilot — @agent:scribe flip to true post-launch
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#eef1f6' },
    { media: '(prefers-color-scheme: dark)', color: '#0a0c11' },
  ],
};

/** Root layout — wraps every page. The inline script applies the saved theme before paint. */
export default function RootLayout({ children }: { readonly children: React.ReactNode }) {
  return (
    // Geist is bundled with the app (no outside font request), so every device shows the same type.
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <Providers>
          <AuthProvider>{children}</AuthProvider>
        </Providers>
      </body>
    </html>
  );
}
