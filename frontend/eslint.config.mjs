import js from "@eslint/js";
import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({
  baseDirectory: import.meta.dirname,
  recommendedConfig: js.configs.recommended,
});

const eslintConfig = [
  ...compat.config({
    extends: ["eslint:recommended", "next/core-web-vitals", "next/typescript"],
  }),
  { ignores: [".next/**", ".next-*/**", "out/**", "build/**", "next-env.d.ts"] },
];

export default eslintConfig;
