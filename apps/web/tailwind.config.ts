import type { Config } from "tailwindcss";
/** Design tokens: one brand blue scale; slate neutrals; semantic colours come from Tailwind's green/amber/red. */
export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: { extend: { colors: { brand: { 50: "#eff6ff", 100: "#dbeafe", DEFAULT: "#1d4ed8", dark: "#12284b" } } } },
  plugins: [],
} satisfies Config;
