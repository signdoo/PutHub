import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({ baseDirectory: import.meta.dirname });

const config = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  { ignores: [".next/**", ".open-next/**", ".wrangler/**", "coverage/**", "next-env.d.ts", "cloudflare-env.d.ts", "workers/**/worker-configuration.d.ts"] },
];

export default config;
