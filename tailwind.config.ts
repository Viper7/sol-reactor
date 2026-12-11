import type { Config } from "tailwindcss";

/**
 * SolReactor design tokens — "reactor control room at night".
 * Graphite surfaces, three text roles, one Cherenkov-blue accent.
 */
const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        surface: {
          deep: "#0f0f10",
          page: "#141415",
          card: "#19191b",
          raised: "#232325",
        },
        fg: {
          DEFAULT: "#ededed",
          2: "#a1a1a6",
          3: "#85858b",
        },
        line: "rgba(237, 237, 237, 0.08)",
        // Cherenkov blue: the glow of a working reactor
        accent: {
          DEFAULT: "#5aa7ff",
          dim: "rgba(90, 167, 255, 0.14)",
        },
        pos: "#4cc38a",
        neg: "#e5484d",
        warn: "#e0a849",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "Consolas", "monospace"],
      },
      fontSize: {
        meta: ["12px", "16px"],
        cap: ["13px", "20px"],
        body: ["14px", "20px"],
      },
      transitionTimingFunction: {
        out: "cubic-bezier(0.22, 1, 0.36, 1)",
      },
      keyframes: {
        rise: {
          from: { opacity: "0", transform: "translateY(8px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: {
        rise: "rise 400ms cubic-bezier(0.22, 1, 0.36, 1) both",
      },
    },
  },
  plugins: [],
};

export default config;
