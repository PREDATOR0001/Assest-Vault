import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    container: {
      center: true,
      padding: "1.5rem",
      screens: { "2xl": "1400px" },
    },
    extend: {
      colors: {
        border: "hsl(var(--border))",
        "border-strong": "hsl(var(--border-strong))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        "surface-subtle": "hsl(var(--surface-subtle))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        sidebar: {
          DEFAULT: "hsl(var(--sidebar))",
          foreground: "hsl(var(--sidebar-foreground))",
          muted: "hsl(var(--sidebar-muted))",
          border: "hsl(var(--sidebar-border))",
        },
        positive: "hsl(var(--positive))",
        negative: "hsl(var(--negative))",
        warning: "hsl(var(--warning))",
        info: "hsl(var(--info))",
        gold: {
          50: "#FBF8F1",
          100: "#F5ECDA",
          200: "#EBD7B0",
          300: "#DFBE7D",
          400: "#CFA14D",
          500: "#B4832E",
          600: "#946821",
          700: "#75501B",
          800: "#5C3F19",
          900: "#4A3317",
          950: "#291B0B",
        },
        obsidian: {
          50: "#F7F7F5",
          100: "#ECEBE6",
          200: "#D9D6CE",
          300: "#B8B5AC",
          400: "#8B8E94",
          500: "#5F6268",
          600: "#43464C",
          700: "#2B2E34",
          800: "#1D2026",
          900: "#141518",
          950: "#0F1115",
        },
        emerald: {
          50: "#F4FAF7",
          100: "#E3F2EB",
          200: "#C9E5D8",
          300: "#9CCCB6",
          400: "#5AA885",
          500: "#1F7A53",
          600: "#176342",
          700: "#135237",
          800: "#0F412C",
          900: "#0C3323",
          950: "#072016",
        },
        /* Legacy neutral/slate aliases harmonized to warm obsidian */
        navy: {
          50: "#F7F7F5",
          100: "#ECEBE6",
          200: "#D9D6CE",
          300: "#B8B5AC",
          400: "#8B8E94",
          500: "#5F6268",
          600: "#43464C",
          700: "#2B2E34",
          800: "#1D2026",
          900: "#141518",
          950: "#0F1115",
        },
      },
      fontFamily: {
        sans: ['"Manrope Variable"', "Manrope", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ['"DM Serif Display"', "Georgia", "serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      borderRadius: {
        "2xl": "1.25rem",
        xl: "1rem",
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "fade-in": {
          from: { opacity: "0", transform: "translateY(4px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "confirm-pulse": {
          "0%": { boxShadow: "0 0 0 0 rgba(180, 131, 46, 0.38)" },
          "70%": { boxShadow: "0 0 0 8px rgba(180, 131, 46, 0)" },
          "100%": { boxShadow: "0 0 0 0 rgba(180, 131, 46, 0)" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "fade-in": "fade-in 0.25s ease-out",
        "confirm-pulse": "confirm-pulse 0.55s ease-out",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};

export default config;
