import type { Config } from "tailwindcss";

/**
 * Design tokens ("Ink and brick"): every colour family the pages use resolves to a CSS variable (see globals.css),
 * so light and dark mode flip together without touching page code. `.dark` on <html> switches the variables.
 */
const SHADES = ["50", "100", "200", "300", "400", "500", "600", "700", "800", "900", "950"] as const;
const scale = (name: string) => Object.fromEntries(SHADES.map(s => [s, `rgb(var(--${name}-${s}) / <alpha-value>)`]));

export default {
  darkMode: "class",
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        white: "rgb(var(--white) / <alpha-value>)",
        slate: scale("slate"), green: scale("green"), amber: scale("amber"), red: scale("red"), blue: scale("blue"), indigo: scale("indigo"),
        coral: { ...scale("coral"), DEFAULT: "rgb(var(--coral-500) / <alpha-value>)" },
        brand: { ...scale("brand"), DEFAULT: "rgb(var(--brand-600) / <alpha-value>)", dark: "rgb(var(--brand-800) / <alpha-value>)" },
        ink: "#0F172A", snow: "#FFFFFF",   // fixed colours that never flip with the theme
      },
      fontFamily: {
        sans: ["var(--font-body)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "var(--font-body)", "ui-sans-serif", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      borderRadius: { xl: "0.875rem", "2xl": "1.25rem", "3xl": "1.75rem" },
      boxShadow: {
        soft: "0 1px 2px rgb(15 23 42 / 0.04), 0 4px 16px -4px rgb(15 23 42 / 0.08)",
        lift: "0 2px 4px rgb(15 23 42 / 0.05), 0 16px 40px -12px rgb(79 70 229 / 0.25)",
      },
      keyframes: {
        "fade-up": { from: { opacity: "0", transform: "translateY(12px)" }, to: { opacity: "1", transform: "none" } },
        "brick-in": { "0%": { opacity: "0", transform: "translateY(-18px) scale(.9)" }, "70%": { opacity: "1", transform: "translateY(2px)" }, "100%": { transform: "none" } },
        float: { "0%,100%": { transform: "translateY(0)" }, "50%": { transform: "translateY(-8px)" } },
        wave: { "0%,100%": { transform: "scaleY(.35)" }, "50%": { transform: "scaleY(1)" } },
        marquee: { from: { transform: "translateX(0)" }, to: { transform: "translateX(-50%)" } },
        "pulse-ring": { "0%": { transform: "scale(.8)", opacity: ".7" }, "100%": { transform: "scale(2.2)", opacity: "0" } },
      },
      animation: {
        "fade-up": "fade-up .6s cubic-bezier(.2,.7,.2,1) both",
        "brick-in": "brick-in .7s cubic-bezier(.2,.7,.2,1) both",
        float: "float 6s ease-in-out infinite",
        wave: "wave 1.1s ease-in-out infinite",
        marquee: "marquee 40s linear infinite",
        "pulse-ring": "pulse-ring 2s cubic-bezier(.2,.7,.2,1) infinite",
      },
    },
  },
  plugins: [],
} satisfies Config;
