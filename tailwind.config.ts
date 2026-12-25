import { heroui } from '@heroui/react';
import type { Config } from "tailwindcss";
import { theme } from "./src/lib/theme";

// HeroUI reads the GhostCart palette from src/lib/theme.ts. The app's surface,
// radius and font variables live in src/app/globals.css.
const { primary, secondary, success, warning, error, neutral } = theme.colors;
const brandColors = {
  // Use the darker brand shade so the white label meets text contrast requirements.
  primary: { ...primary, DEFAULT: primary[700], foreground: theme.button.primary.textColor },
  secondary: { ...secondary, DEFAULT: secondary[500], foreground: neutral[900] },
  success: { DEFAULT: success.DEFAULT, foreground: neutral[900] },
  warning: { DEFAULT: warning.DEFAULT, foreground: neutral[900] },
  danger: { DEFAULT: error.DEFAULT, foreground: neutral[900] },
};

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    "./node_modules/@heroui/theme/dist/**/*.{js,ts,jsx,tsx}",
    // npm ci currently installs HeroUI's theme under its React package.
    "./node_modules/@heroui/react/node_modules/@heroui/theme/dist/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  safelist: ['dark'],
  theme: {
    extend: {
      colors: {
        // Keep numbered utilities and expose the unnumbered HeroUI colors too.
        primary: { ...primary, DEFAULT: 'hsl(var(--heroui-primary) / <alpha-value>)' },
        secondary: { ...secondary, DEFAULT: 'hsl(var(--heroui-secondary) / <alpha-value>)' },
        success: theme.colors.success,
        warning: theme.colors.warning,
        error: theme.colors.error,
        info: theme.colors.info,
        neutral: theme.colors.neutral,
        background: 'var(--background)',
        surface: 'var(--surface)',
        'surface-elevated': 'var(--surface-elevated)',
        foreground: 'var(--foreground)',
        'muted-foreground': 'var(--muted-foreground)',
        border: 'var(--border)',
        canvas: 'var(--canvas)',
        island: 'var(--island)',
        'island-muted': 'var(--island-muted)',
        accent: 'var(--accent)',
      },
      spacing: theme.spacing,
      borderRadius: theme.borderRadius,
      boxShadow: theme.shadows,
      // Motion (UI plan Phase D): short, ease-out, and switched off by the global
      // prefers-reduced-motion rule in globals.css.
      keyframes: {
        'toast-in': { from: { opacity: '0', transform: 'translateX(16px)' }, to: { opacity: '1', transform: 'none' } },
        'toast-out': { from: { opacity: '1', transform: 'none' }, to: { opacity: '0', transform: 'translateX(16px)' } },
        shake: {
          '0%, 100%': { transform: 'translateX(0)' },
          '20%, 60%': { transform: 'translateX(-6px)' },
          '40%, 80%': { transform: 'translateX(6px)' },
        },
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
      },
      animation: {
        'toast-in': 'toast-in 150ms ease-out',
        'toast-out': 'toast-out 120ms ease-in forwards',
        shake: 'shake 250ms ease-out',
        'fade-in': 'fade-in 180ms ease-out',
      },
      // Tighter line-height on the large sizes used for headings and big numbers.
      fontSize: {
        xl: ['1.25rem', { lineHeight: '1.6rem' }],
        '2xl': ['1.5rem', { lineHeight: '1.25' }],
        '3xl': ['1.875rem', { lineHeight: '1.2' }],
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'monospace'],
      },
    },
  },
  plugins: [
    // HeroUI ships Tailwind 4 plugin types. Its runtime uses the v3-compatible hooks.
    heroui({
      layout: {
        radius: {
          small: 'var(--radius-sm)',
          medium: 'var(--radius-md)',
          large: 'var(--radius-lg)',
        },
      },
      themes: {
        light: {
          colors: {
            ...brandColors,
            default: { ...neutral, DEFAULT: neutral[100], foreground: neutral[900] },
            focus: primary[700],
          },
        },
        dark: {
          colors: {
            ...brandColors,
            default: {
              50: neutral[900],
              100: neutral[800],
              200: neutral[700],
              300: neutral[600],
              400: neutral[500],
              500: neutral[400],
              600: neutral[300],
              700: neutral[200],
              800: neutral[100],
              900: neutral[50],
              DEFAULT: neutral[800],
              foreground: neutral[50],
            },
            focus: primary[400],
          },
        },
      },
    }) as unknown as NonNullable<Config['plugins']>[number],
  ],
};

export default config;
