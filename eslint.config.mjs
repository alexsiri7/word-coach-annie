import tseslint from "@typescript-eslint/eslint-plugin";
import tsParser from "@typescript-eslint/parser";

export default [
  {
    files: ["src/**/*.ts", "src/**/*.tsx"],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
      },
    },
    plugins: {
      "@typescript-eslint": tseslint,
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector:
            ":not(TaggedTemplateExpression[tag.name='apiPath']) > TemplateLiteral[expressions.length>0][quasis.0.value.raw=/^\\x2Fapi\\x2F/]",
          message:
            "Tag /api/ URLs that interpolate values with apiPath (src/lib/api-path.ts), so each value is encoded.",
        },
      ],
    },
  },
  {
    files: ["src/__tests__/**/*.ts", "src/__tests__/**/*.tsx"],
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      "no-restricted-syntax": "off",
    },
  },
  {
    // src/lib/game/punland and punland-prompt are fetched from Punland by scripts/punland-validator.mjs.
    ignores: [".next/", "node_modules/", "scripts/", "src/lib/game/punland/", "src/lib/game/punland-prompt/"],
  },
];
