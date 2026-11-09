import eslint from "@eslint/js";
import nextVitals from "eslint-config-next/core-web-vitals";
import globals from "globals";
import tseslint from "typescript-eslint";

const nextWorkspaceRoots = ["apps/web", "apps/cloud-web"];
const nextDefaultFiles = ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"];
const nextWorkspaceFiles = nextWorkspaceRoots.flatMap((root) =>
  nextDefaultFiles.map((pattern) => `${root}/${pattern}`),
);
const scopedNextVitals = nextVitals.map((config) => {
  if (
    config.name !== "next" &&
    config.name !== "next/typescript" &&
    config.name !== "next/core-web-vitals"
  ) {
    return config;
  }
  const files = config.files ?? nextDefaultFiles;
  return {
    ...config,
    files: nextWorkspaceRoots.flatMap((root) => files.map((pattern) => `${root}/${pattern}`)),
  };
});

export default tseslint.config(
  {
    ignores: [
      "CERG-R(ASe)LDLOMLAN SOURCE/**",
      "**/.next/**",
      "**/coverage/**",
      "**/dist/**",
      "**/node_modules/**",
      "node_modules.incomplete/**",
      "fixtures/dropbox/**",
      "knowledge/regex/**",
      "WORKFLOWS/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  ...scopedNextVitals,
  {
    files: ["**/*.{js,mjs,cjs}"],
    rules: {
      ...tseslint.configs.disableTypeChecked.rules,
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
      parserOptions: {
        projectService: {
          allowDefaultProject: ["*.config.ts", "tests/e2e/*.ts"],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-confusing-void-expression": "off",
      "@typescript-eslint/no-deprecated": "off",
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: false }],
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/require-await": "off",
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      "no-control-regex": "off",
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    files: nextWorkspaceFiles,
    rules: {
      "@next/next/no-html-link-for-pages": ["error", "apps/web"],
    },
  },
  {
    files: ["**/*.test.ts", "**/*.spec.ts", "tests/**/*.ts", "**/*.config.ts"],
    rules: {
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-return": "off",
    },
  },
);
