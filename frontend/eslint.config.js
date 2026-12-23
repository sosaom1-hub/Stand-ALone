import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["node_modules", "dist", "../backend"] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    rules: {
      // DOM is built with textContent / createElement only; innerHTML is an XSS foot-gun.
      "no-restricted-properties": ["error", { property: "innerHTML", message: "Use textContent / h() instead." },
        { property: "outerHTML", message: "Use textContent / h() instead." }],
    },
  },
  {
    files: ["tests/**"],
    rules: { "@typescript-eslint/no-non-null-assertion": "off" },
  },
);
