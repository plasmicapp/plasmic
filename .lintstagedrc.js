module.exports = {
  "*.{js,jsx,ts,tsx,cjs,mjs,cts,mts}": [
    "oxlint --fix --no-error-on-unmatched-pattern",
    "oxfmt --no-error-on-unmatched-pattern",
  ],
  "*.{json,jsonc,css,less,scss,md,xml,yml,yaml}": [
    "oxfmt --no-error-on-unmatched-pattern",
  ],
  "Dockerfile*": ["hadolint --failure-threshold=error"],

  // Format HCL/Terragrunt files, but never touch generated *.lock.hcl (excluded via extglob)
  "!(*lock).hcl": (files) => {
    return files.map((f) => `terragrunt hcl format --file "${f}"`);
  },

  // Terraform files (format on commit)
  "*.tf": (files) => {
    const path = require("path");
    const dirs = [...new Set(files.map((f) => path.dirname(f)))];
    return [
      "tofu fmt -write=true",
      ...dirs.map((d) => `tflint --chdir "${d}"`),
    ];
  },

  "platform/wab/src/wab/server/bundle-migrations/**/*": [
    "platform/wab/tools/bundle-migration-check.sh",
  ],
  "platform/wab/src/wab/server/db/check-bundle-migrations.ts": [
    "platform/wab/tools/bundle-migration-check.sh",
  ],

  "platform/wab/src/wab/server/pkg-mgr/**/*.{json,ts}": [
    "tsx --tsconfig platform/wab/tsconfig.tools.json platform/wab/src/wab/server/pkg-mgr/plume-pkg-mgr.ts check",
  ],
  "platform/wab/src/wab/shared/model/model-schema.ts": [
    "tsx --tsconfig platform/wab/tsconfig.tools.json platform/wab/tools/check-instanceof-model.ts",
    // TODO: re-enable checkWeakRefs? currently has 600+ unhandled paths
    // "tsx --tsconfig platform/wab/tsconfig.tools.json platform/wab/tools/checkWeakRefs.ts",
  ],
};
