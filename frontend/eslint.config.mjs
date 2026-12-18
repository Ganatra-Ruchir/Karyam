import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

/**
 * House rules that point at the shared primitives. They are warnings while
 * existing code is swept, so they show where to look without failing a run.
 */
const houseRules = {
  // A swallowed failure renders as "no data". Surface it (toast or ErrorState).
  "no-empty": ["warn", { allowEmptyCatch: false }],

  "no-restricted-globals": [
    "warn",
    { name: "confirm", message: "Use useConfirm() or <ConfirmDialog> from @/components/ui/confirm-dialog." },
    { name: "prompt", message: "Use useReasonPrompt() or <ReasonDialog> from @/components/ui/confirm-dialog." },
    { name: "alert", message: "Use toast from @/components/ui/use-toast." },
  ],
  "no-restricted-properties": [
    "warn",
    { object: "window", property: "confirm", message: "Use useConfirm() or <ConfirmDialog> from @/components/ui/confirm-dialog." },
    { object: "window", property: "prompt", message: "Use useReasonPrompt() or <ReasonDialog> from @/components/ui/confirm-dialog." },
    { object: "window", property: "alert", message: "Use toast from @/components/ui/use-toast." },
  ],

  "no-restricted-imports": [
    "warn",
    {
      paths: [
        { name: "react-hot-toast", message: "No <Toaster> for it is mounted, so it shows nothing. Use toast from @/components/ui/use-toast." },
      ],
    },
  ],

  "no-restricted-syntax": [
    "warn",
    {
      // `x.toLocaleString()` / `toLocaleDateString()` with no locale renders in
      // the viewer's OS locale, so ₹ and dates differ per machine.
      selector:
        "CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/][arguments.length=0]",
      message: "A locale-less toLocale*String() follows the viewer's OS locale. Use formatINR / formatNumberIN / formatDate / formatTime from @/lib/format.",
    },
    {
      selector:
        "CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/] > Literal.arguments:first-child[value='en-US']",
      message: "Use @/lib/format (en-IN, organisation time zone) instead of en-US.",
    },
    {
      // `new Date().toISOString().split('T')[0]` is the UTC date: yesterday in India until 05:30.
      selector:
        "CallExpression[callee.property.name='split'][callee.object.type='CallExpression'][callee.object.callee.property.name='toISOString']",
      message: "That is the UTC date. Use todayInputValue() / toDateInputValue() from @/lib/format.",
    },
  ],
};

const eslintConfig = [
  // `next lint` used to exclude build output on our behalf; running eslint
  // directly does not, and generated bundles are not ours to lint.
  { ignores: [".next/**", "out/**", "build/**", "next-env.d.ts"] },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  { files: ["src/**/*.{ts,tsx}"], rules: houseRules },
  {
    // The formatters themselves are where locale handling lives.
    files: ["src/lib/format.ts"],
    rules: { "no-restricted-syntax": "off" },
  },
];

export default eslintConfig;
