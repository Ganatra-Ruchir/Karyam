/**
 * Palette colours resolve through CSS variables (see globals.css) so that they
 * take opacity modifiers and retheme in dark mode.
 *
 * Each palette class goes through a per-role variable with the primitive as
 * fallback: backgrounds read --bg-<hue>-<shade>, text-like utilities
 * --tx-<hue>-<shade>, border-like ones --bd-<hue>-<shade>. Light mode defines
 * none of the role variables, so every class renders the stock Tailwind
 * colour; `.dark` overrides only the shades whose light value would be
 * unreadable on a black page.
 */
const PALETTES = ['gray', 'slate', 'zinc', 'blue', 'sky', 'indigo', 'violet', 'purple', 'pink', 'rose', 'red', 'orange', 'amber', 'yellow', 'green', 'emerald', 'teal'];
const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'];

const paletteFor = (role) =>
  Object.fromEntries(
    PALETTES.map((hue) => [
      hue,
      Object.fromEntries(
        SHADES.map((shade) => {
          const base = `var(--${hue}-${shade})`;
          const channels = role ? `var(--${role}-${hue}-${shade}, ${base})` : base;
          return [shade, `rgb(${channels} / <alpha-value>)`];
        })
      ),
    ])
  );

const BG = paletteFor('bg');
const TX = paletteFor('tx');
const BD = paletteFor('bd');

/**
 * A token held as a full colour in a CSS variable (hex, or rgba in dark mode).
 * Plain classes use the variable as is; an opacity modifier (`bg-primary/10`)
 * mixes it with transparent. Without this, Tailwind cannot apply the modifier
 * and silently generates no CSS for the class.
 */
const token = (variable) => ({ opacityValue }) =>
  opacityValue === undefined || String(opacityValue).startsWith('var(')
    ? `var(${variable})`
    : `color-mix(in srgb, var(${variable}) calc(${opacityValue} * 100%), transparent)`;

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: "class",
  content: [
    "./src/**/*.{js,ts,jsx,tsx}",
    "./pages/**/*.{js,ts,jsx,tsx}",
    "./app/**/*.{js,ts,jsx,tsx}",
    "./components/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      /* ===== COLORS (Primitive + Semantic + Shadcn) ===== */
      colors: {
        /* --- Primitive Color Scales (base mapping; utilities use the role maps below) --- */
        ...paletteFor(null),

        /* --- Shadcn Compatibility Colors --- */
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        primary: {
          DEFAULT: token('--color-primary'),
          hover: token('--color-primary-hover'),
          active: token('--color-primary-active'),
          subtle: token('--color-primary-subtle'),
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        border: 'hsl(var(--border-hsl))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',

        /* --- Semantic Status Colors --- */
        success: {
          DEFAULT: token('--color-success'),
          subtle: token('--color-success-subtle'),
        },
        warning: {
          DEFAULT: token('--color-warning'),
          subtle: token('--color-warning-subtle'),
        },
        error: {
          DEFAULT: token('--color-error'),
          subtle: token('--color-error-subtle'),
        },
        info: {
          DEFAULT: token('--color-info'),
          subtle: token('--color-info-subtle'),
        },

        /* --- Semantic Text Colors --- */
        'text-primary': token('--color-text-primary'),
        'text-secondary': token('--color-text-secondary'),
        'text-tertiary': token('--color-text-tertiary'),
        'text-inverse': token('--color-text-inverse'),
        'text-link': token('--color-text-link'),

        /* --- Semantic Background Colors --- */
        'bg-primary': token('--color-bg-primary'),
        'bg-secondary': token('--color-bg-secondary'),
        'bg-tertiary': token('--color-bg-tertiary'),
        'bg-inverse': token('--color-bg-inverse'),
        'bg-overlay': token('--color-bg-overlay'),

        /* --- Semantic Border Colors --- */
        'border-default': token('--color-border-default'),
        'border-strong': token('--color-border-strong'),
        'border-focus': token('--color-border-focus'),

        /* --- Focus Ring --- */
        'focus-ring': token('--color-focus-ring'),
      },

      /* ===== PALETTE BY ROLE (see the note at the top of this file) ===== */
      backgroundColor: BG,
      gradientColorStops: BG,
      boxShadowColor: BG,
      textColor: TX,
      fill: TX,
      stroke: TX,
      placeholderColor: TX,
      caretColor: TX,
      accentColor: TX,
      textDecorationColor: TX,
      borderColor: BD,
      divideColor: BD,
      outlineColor: BD,
      ringColor: BD,
      ringOffsetColor: BD,

      /* ===== FONT FAMILY ===== */
      fontFamily: {
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
      },

      /* ===== FONT SIZE ===== */
      fontSize: {
        'xs': ['var(--font-size-xs)', { lineHeight: 'var(--leading-normal)' }],
        'sm': ['var(--font-size-sm)', { lineHeight: 'var(--leading-normal)' }],
        'base': ['var(--font-size-base)', { lineHeight: 'var(--leading-normal)' }],
        'md': ['var(--font-size-md)', { lineHeight: 'var(--leading-normal)' }],
        'lg': ['var(--font-size-lg)', { lineHeight: '1.4' }],
        'xl': ['var(--font-size-xl)', { lineHeight: '1.35' }],
        '2xl': ['var(--font-size-2xl)', { lineHeight: '1.3' }],
        '3xl': ['var(--font-size-3xl)', { lineHeight: 'var(--leading-tight)' }],
        '4xl': ['var(--font-size-4xl)', { lineHeight: '1.2' }],
      },

      /* ===== FONT WEIGHT ===== */
      fontWeight: {
        normal: 'var(--font-weight-normal)',
        medium: 'var(--font-weight-medium)',
        semibold: 'var(--font-weight-semibold)',
        bold: 'var(--font-weight-bold)',
      },

      /* ===== LINE HEIGHT ===== */
      lineHeight: {
        tight: 'var(--leading-tight)',
        normal: 'var(--leading-normal)',
        relaxed: 'var(--leading-relaxed)',
      },

      /* ===== SPACING ===== */
      spacing: {
        '0': 'var(--space-0)',
        'px': 'var(--space-px)',
        '0.5': 'var(--space-0-5)',
        '1': 'var(--space-1)',
        '1.5': 'var(--space-1-5)',
        '2': 'var(--space-2)',
        '2.5': 'var(--space-2-5)',
        '3': 'var(--space-3)',
        '4': 'var(--space-4)',
        '5': 'var(--space-5)',
        '6': 'var(--space-6)',
        '8': 'var(--space-8)',
        '10': 'var(--space-10)',
        '12': 'var(--space-12)',
        '16': 'var(--space-16)',
        '20': 'var(--space-20)',
        '24': 'var(--space-24)',
        '32': 'var(--space-32)',
        '40': 'var(--space-40)',
        '48': 'var(--space-48)',
        '56': 'var(--space-56)',
        '64': 'var(--space-64)',
        'sidebar': 'var(--sidebar-width)',
        'sidebar-collapsed': 'var(--sidebar-collapsed)',
        'navbar': 'var(--navbar-height)',
      },

      /* ===== BORDER RADIUS ===== */
      borderRadius: {
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        DEFAULT: 'var(--radius)',
        lg: 'var(--radius-lg)',
        xl: 'var(--radius-xl)',
        '2xl': 'var(--radius-2xl)',
        full: 'var(--radius-full)',
      },

      /* ===== BOX SHADOW ===== */
      boxShadow: {
        'xs': 'var(--shadow-xs)',
        'sm': 'var(--shadow-sm)',
        'md': 'var(--shadow-md)',
        'lg': 'var(--shadow-lg)',
        'xl': 'var(--shadow-xl)',
        '2xl': 'var(--shadow-2xl)',
        'inner': 'var(--shadow-inner)',
        'glow': 'var(--shadow-glow)',
      },

      /* ===== Z-INDEX ===== */
      zIndex: {
        'dropdown': 'var(--z-dropdown)',
        'sticky': 'var(--z-sticky)',
        'header': 'var(--z-header)',
        'overlay': 'var(--z-overlay)',
        'modal': 'var(--z-modal)',
        'popover': 'var(--z-popover)',
        'toast': 'var(--z-toast)',
        'tooltip': 'var(--z-tooltip)',
      },

      /* ===== ANIMATIONS ===== */
      animation: {
        'fade-in': 'fadeIn var(--duration-normal) var(--ease-out)',
        'slide-up': 'slideUp var(--duration-normal) var(--ease-out)',
        'slide-down': 'slideDown var(--duration-normal) var(--ease-out)',
        'slide-in-right': 'slideInRight var(--duration-normal) var(--ease-out)',
        'slide-in-left': 'slideInLeft var(--duration-normal) var(--ease-out)',
        'scale-in': 'scaleIn var(--duration-normal) var(--ease-spring)',
        'scale-out': 'scaleOut var(--duration-fast) var(--ease-out)',
        'shimmer': 'shimmer 1.5s ease-in-out infinite',
        'spin-slow': 'spin 2s linear infinite',
        'pulse-slow': 'pulse 2s ease-in-out infinite',
        'float': 'float 3s ease-in-out infinite',
        'glow-pulse': 'glow-pulse 2s ease-in-out infinite',
        'gradient-shift': 'gradient-shift 3s ease infinite',
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
      },

      keyframes: {
        fadeIn: {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        slideUp: {
          from: { opacity: '0', transform: 'translateY(10px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        slideDown: {
          from: { opacity: '0', transform: 'translateY(-10px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        slideInRight: {
          from: { opacity: '0', transform: 'translateX(20px)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        slideInLeft: {
          from: { opacity: '0', transform: 'translateX(-20px)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        scaleIn: {
          from: { opacity: '0', transform: 'scale(0.92)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
        scaleOut: {
          from: { opacity: '1', transform: 'scale(1)' },
          to: { opacity: '0', transform: 'scale(0.92)' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
        float: {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-4px)' },
        },
        'glow-pulse': {
          '0%, 100%': { boxShadow: '0 0 5px rgba(59, 130, 246, 0.2)' },
          '50%': { boxShadow: '0 0 20px rgba(59, 130, 246, 0.4)' },
        },
        'gradient-shift': {
          '0%': { backgroundPosition: '0% 50%' },
          '50%': { backgroundPosition: '100% 50%' },
          '100%': { backgroundPosition: '0% 50%' },
        },
        'accordion-down': {
          from: { height: '0', opacity: '0' },
          to: { height: 'var(--radix-accordion-content-height)', opacity: '1' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)', opacity: '1' },
          to: { height: '0', opacity: '0' },
        },
      },

      /* ===== TRANSITION DURATION ===== */
      transitionDuration: {
        'instant': 'var(--duration-instant)',
        'fast': 'var(--duration-fast)',
        'normal': 'var(--duration-normal)',
        'slow': 'var(--duration-slow)',
        'slower': 'var(--duration-slower)',
      },

      /* ===== TRANSITION TIMING FUNCTION ===== */
      transitionTimingFunction: {
        'ease-out': 'var(--ease-out)',
        'ease-in': 'var(--ease-in)',
        'ease-in-out': 'var(--ease-in-out)',
        'bounce': 'var(--ease-bounce)',
        'spring': 'var(--ease-spring)',
      },

      /* ===== MAX WIDTH (Container Widths) ===== */
      maxWidth: {
        'container-sm': 'var(--container-sm)',
        'container-md': 'var(--container-md)',
        'container-lg': 'var(--container-lg)',
        'container-xl': 'var(--container-xl)',
        'container-full': 'var(--container-full)',
        'prose': '65ch',
      },

      /* ===== WIDTH (Container Widths) ===== */
      width: {
        'container-sm': 'var(--container-sm)',
        'container-md': 'var(--container-md)',
        'container-lg': 'var(--container-lg)',
        'container-xl': 'var(--container-xl)',
        'container-full': 'var(--container-full)',
        'sidebar': 'var(--sidebar-width)',
        'sidebar-collapsed': 'var(--sidebar-collapsed)',
      },

      /* ===== HEIGHT ===== */
      height: {
        'navbar': 'var(--navbar-height)',
      },

      /* ===== MIN HEIGHT ===== */
      minHeight: {
        'navbar': 'var(--navbar-height)',
      },

      /* ===== OPACITY ===== */
      opacity: {
        'disabled': 'var(--opacity-disabled)',
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
}
