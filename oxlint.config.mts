const TYPES = `Animation|AnimationSequence|AnyType|Arena|ArenaChild|ArenaFrame|ArenaFrameCell|ArenaFrameGrid|ArenaFrameRow|Arg|ArgType|BindingStruct|BoolType|Choice|ClassNamePropType|CodeComponentHelper|CodeComponentMeta|CodeComponentVariantMeta|CodeLibrary|CollectionExpr|ColorPropType|ColumnsConfig|ColumnsSetting|Component|ComponentArena|ComponentDataQuery|ComponentInstance|ComponentServerQuery|ComponentSwapSplitContent|ComponentTemplateInfo|ComponentVariantGroup|ComponentVariantSplitContent|CompositeExpr|CustomCode|CustomFunction|CustomFunctionExpr|DataSourceOpExpr|DataSourceTemplate|DataToken|DateRangeStrings|DateString|DefaultStylesClassNamePropType|DefaultStylesPropType|EventHandler|Expr|ExprText|FigmaComponentMapping|FunctionArg|FunctionExpr|FunctionType|GenericEventHandler|GlobalVariantGroup|GlobalVariantGroupParam|GlobalVariantSplitContent|HostLessPackageInfo|HrefType|ImageAsset|ImageAssetRef|Img|Interaction|KeyFrame|LabeledSelector|MapExpr|Marker|Mixin|MultiChoice|NameArg|NamedState|NodeMarker|Num|ObjectPath|PageArena|PageHref|PageMeta|Param|PlumeInfo|PlumeInstance|PrimitiveType|ProjectDependency|PropParam|QueryData|QueryInvalidationExpr|QueryRef|RandomSplitSlice|RawText|RenderExpr|RenderFuncType|RenderableType|Rep|RichText|Rule|RuleSet|Scalar|SegmentSplitSlice|SelectorRuleSet|Site|SlotParam|Split|SplitContent|SplitSlice|State|StateChangeHandlerParam|StateParam|StrongFunctionArg|StyleExpr|StyleMarker|StyleNode|StylePropType|StyleScopeClassNamePropType|StyleToken|StyleTokenOverride|StyleTokenRef|TargetType|TemplatedString|Text|Theme|ThemeLayoutSettings|ThemeStyle|Token|TplComponent|TplNode|TplRef|TplSlot|TplTag|Var|VarRef|Variant|VariantGroup|VariantGroupState|VariantSetting|VariantedRuleSet|VariantedValue|VariantsRef|VirtualRenderExpr`;

import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "oxlint";

const clientFiles = [
  "platform/wab/src/wab/main.tsx",
  "platform/wab/src/wab/client/**/*.ts",
  "platform/wab/src/wab/client/**/*.tsx",
];
const serverFiles = [
  "platform/wab/src/wab/server/**/*.ts",
  "platform/wab/src/wab/server/**/*.tsx",
];
const testFiles = [
  "**/*.spec.ts",
  "**/*.spec.tsx",
  "**/*-spec.ts",
  "**/*-spec.tsx",
  "**/*.stories.tsx",
  "**/*.test.ts",
  "**/*.test.tsx",
  "**/__testonly__/**/*",
  "**/__mocks__/**/*",
];

// Find all files in the repo with overlay, e.g. `foo.external.ts` -> `foo.ts`.
// There are two stub types (see copy.bara.sky):
//   - `.external.` : replaces files in both public and enterprise sync
//   - `.public.`   : replaces files only in public sync
function findOverlayTargets(root: string) {
  const targets: string[] = [];
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (
        entry.name.includes(".external.") ||
        entry.name.includes(".public.")
      ) {
        targets.push(
          path
            .relative(import.meta.dirname, full)
            .replace(".external", "")
            .replace(".public", ""),
        );
      }
    }
  };
  walk(root);
  return targets;
}

const internalFiles = ["**/enterprise/**", "**/internal/**", "**/*.internal*"];
const overlayTargets = findOverlayTargets(
  path.join(import.meta.dirname, "platform/wab/src"),
);

// Public synced files can't import enterprise/internal code.
const noEnterpriseImportPattern = {
  group: internalFiles,
  message:
    "Either move this file under `enterprise/`/`internal/`, or add an `.external`/`.public`" +
    "stub sibling to override it (see copy.bara.sky).",
};

// Shared by the top-level rule and the import overrides (which replace it per-file).
const restrictedImportPaths = [
  {
    name: "@plasmicapp/host",
    importNames: ["registerComponent", "CodeComponentMeta"],
    message: "Please import from @plasmicapp/host/registerComponent instead",
  },
  {
    name: "antd",
    importNames: ["Modal"],
    message:
      "Please use drop-in replacement src/wab/client/components/widgets/Modal.tsx instead",
  },
  {
    name: "react-use",
    importNames: ["useAsync", "useAsyncRetry", "useAsyncFn"],
    message: "Please use useAsyncStrict()/useAsyncFnStrict() instead",
  },
  {
    name: "react-use/lib/useAsync",
    message: "Please use useAsyncStrict() instead",
  },
  {
    name: "react-use/lib/useAsyncRetry",
    message: "Please use useAsyncStrict() instead",
  },
  {
    name: "react-use/lib/useAsyncFn",
    message: "Please use useAsyncFnStrict() instead",
  },
];

// Only test files may reference a module's `_testonly`.
const restrictedTestonlySyntaxRule = {
  selector:
    ":matches(ImportSpecifier[imported.name=/^_testonly/], ExportSpecifier[local.name=/^_testonly/], MemberExpression[property.name=/^_testonly/])",
  message:
    "`_testonly` is only for tests. Please use the module's real exports.",
};

const primitiveChecks = "isString|isNumber|isBoolean|isFinite|isNaN";

const restrictedSyntaxRules = [
  {
    selector: `CallExpression[callee.name='ensureInstance'][arguments.length=2] > Identifier[name=/\\b(${TYPES})\\b/]`,
    message:
      "ensureInstance cannot be called on model types. Use ensureKnownXXX instead.",
  },
  {
    selector: `BinaryExpression[operator='instanceof'] > Identifier[name=/\\b(${TYPES})\\b/]`,
    message:
      "instanceof cannot be used with model types. Use isKnownXXX instead.",
  },
  {
    // Except Number.isFinite/Number.isNaN, these accept boxed primitives (e.g.
    // `new String("a")`) or coerce their argument to a number.
    selector: `CallExpression:matches([callee.name=/^(${primitiveChecks})$/], [callee.property.name=/^(${primitiveChecks})$/]):not([callee.object.name='Number'])`,
    message:
      'Please use `typeof x === "string"` (or "number"/"boolean") or `Number.isFinite()`/`Number.isNaN()` instead.',
  },
];

const productionSyntaxRules = [
  ...restrictedSyntaxRules,
  restrictedTestonlySyntaxRule,
];

const restrictedProperties = [
  {
    object: "L",
    property: "remove",
    message:
      "Please use common.removeWhere() instead; L.remove() does not work well with mobx arrays",
  },
  {
    object: "L",
    property: "pull",
    message:
      "Please use common.remove() instead; L.pull() does not work well with mobx arrays",
  },
  {
    object: "req",
    property: "login",
    message: "Please use doLogin() instead",
  },
  {
    object: "req",
    property: "logIn",
    message: "Please use doLogin() instead",
  },
  {
    object: "req",
    property: "logout",
    message: "Please use doLogout() instead",
  },
  {
    object: "req",
    property: "logOut",
    message: "Please use doLogout() instead",
  },
  {
    object: "window",
    property: "prompt",
    message:
      "Please use reactPrompt() instead; window.prompt() does not work well with app hosting",
  },
  {
    property: "findOneOrFail",
    message:
      "Please prefer `findExactlyOne` instead, to ensure no more than one row will match",
  },
];

// Only test files may import from `__testonly__/`.
const noTestImportPattern = {
  group: ["**/__testonly__/**"],
  message:
    "Only test files can import files in `__testonly__/`. Please move this file inside `__testonly__/`",
};

const noAntdLibPattern = {
  group: ["antd/lib", "antd/lib/**"],
  message:
    'Import from "antd" instead. Components from "antd/lib" don\'t get Studio\'s antd theme.',
};

const noClientImports = {
  group: ["**/client/**"],
  allowTypeImports: true,
  message:
    "Only client files can import client code at runtime. Use import type for types.",
};
const noServerImports = {
  group: ["**/server/**"],
  allowTypeImports: true,
  message:
    "Only server files can import server code at runtime. Use import type for types.",
};

export default defineConfig({
  ignorePatterns: [
    ".tmp",
    "build",
    "node_modules",
    "storybook-static",

    "internal/",
    "packages/create-plasmic-app/cpa-out/",
    "platform/canvas-packages/internal_pkgs/",
    "platform/loader-tests/src/cra/*/",
    "platform/loader-tests/src/gatsby/*/",
    "platform/loader-tests/src/html/*/",
    "platform/loader-tests/src/nextjs/*/",
    "platform/wab/create-react-app-new/",
    "platform/wab/deps/",
    "platform/wab/public/static/",
    "platform/wab/src/wab/client/plasmic/",
    "platform/wab/src/wab/client/sandboxes/",
    "platform/wab/src/wab/shared/model/classes.ts",
    "platform/wab/src/wab/shared/model/classes-metas.ts",

    // The below packages lint themselves.
    "examples/",
    "platform/figma-plugin-web/",
    "platform/host-test/",
  ],
  rules: {
    "constructor-super": "error",
    "for-direction": "error",
    "getter-return": "error",
    "no-async-promise-executor": "error",
    "no-case-declarations": "error",
    "no-class-assign": "error",
    "no-compare-neg-zero": "error",
    "no-cond-assign": "error",
    "no-const-assign": "error",
    "no-control-regex": "error",
    "no-delete-var": "error",
    "no-dupe-else-if": "error",
    "no-dupe-keys": "error",
    "no-duplicate-case": "error",
    "no-empty-character-class": "error",
    "no-empty-pattern": "error",
    "no-ex-assign": "error",
    "no-extra-boolean-cast": "error",
    "no-fallthrough": "error",
    "no-func-assign": "error",
    "no-global-assign": "error",
    "no-import-assign": "error",
    "no-inner-declarations": "error",
    "no-invalid-regexp": "error",
    "no-irregular-whitespace": "error",
    "no-loss-of-precision": "error",
    "no-misleading-character-class": "error",
    "no-new-native-nonconstructor": "error",
    "no-nonoctal-decimal-escape": "error",
    "no-obj-calls": "error",
    "no-prototype-builtins": "error",
    "no-regex-spaces": "error",
    "no-self-assign": "error",
    "no-setter-return": "error",
    "no-shadow-restricted-names": "error",
    "no-sparse-arrays": "error",
    "no-this-before-super": "error",
    "no-unexpected-multiline": "error",
    "no-unreachable": "error",
    "no-unsafe-finally": "error",
    "no-unsafe-negation": "error",
    "no-unsafe-optional-chaining": "error",
    "no-unused-labels": "error",
    "no-useless-backreference": "error",
    "no-useless-catch": "error",
    "no-useless-escape": "error",
    "no-with": "error",
    "require-yield": "error",
    "use-isnan": "error",
    "valid-typeof": "error",

    "no-array-constructor": "error",
    "typescript/ban-ts-comment": "error",
    "typescript/no-duplicate-enum-values": "error",
    "typescript/no-extra-non-null-assertion": "error",
    "typescript/no-misused-new": "error",
    "typescript/no-non-null-asserted-optional-chain": "error",
    "typescript/no-unnecessary-type-constraint": "error",
    "typescript/no-unsafe-declaration-merging": "error",
    "typescript/no-wrapper-object-types": "error",
    "typescript/prefer-as-const": "error",
    "typescript/prefer-namespace-keyword": "error",
    "prefer-rest-params": "error",

    curly: "error",
    "no-restricted-properties": ["error", ...restrictedProperties],
    "no-restricted-globals": [
      "error",
      {
        name: "prompt",
        message:
          "Please use reactPrompt() instead; window.prompt() does not work well with app hosting",
      },
    ],
    "no-restricted-imports": ["error", { paths: restrictedImportPaths }],
    "eslint-js/no-restricted-syntax": ["error", ...productionSyntaxRules],
    "react/forbid-elements": [
      "error",
      {
        forbid: [
          {
            element: "Link",
            message:
              "Please use <PublicLink> instead to make sure it works with app hosting",
          },
        ],
      },
    ],
    "no-shadow": "error",
    "no-var": "error",
    "no-constant-condition": ["error", { checkLoops: false }],
    "no-empty": ["error", { allowEmptyCatch: true }],
    "prefer-const": "warn",
    "no-unused-vars": [
      "error",
      {
        argsIgnorePattern: "^_",
        varsIgnorePattern: "^_",
        caughtErrors: "none",
        caughtErrorsIgnorePattern: "^_",
      },
    ],
    "typescript/triple-slash-reference": [
      "error",
      {
        types: "always",
      },
    ],
  },
  env: {
    builtin: true,
    es6: true,
    node: true,
    browser: true,
  },
  overrides: [
    {
      // Repo-wide guard. The wab overrides below replace this rule per-file
      // and re-add the pattern alongside their own.
      files: ["**/*.ts", "**/*.tsx", "**/*.js", "**/*.jsx"],
      excludeFiles: testFiles,
      rules: {
        "no-restricted-imports": [
          "error",
          { paths: restrictedImportPaths, patterns: [noTestImportPattern] },
        ],
      },
    },

    {
      // TypeScript already reports undefined names in TS files.
      files: ["**/*.js", "**/*.jsx", "**/*.cjs", "**/*.mjs"],
      rules: {
        "no-undef": "error",
      },
    },

    {
      files: ["platform/wab/src/**/*.ts", "platform/wab/src/**/*.tsx"],
      rules: {
        "typescript/switch-exhaustiveness-check": [
          "error",
          { considerDefaultExhaustiveForUnions: true },
        ],
        "no-restricted-properties": [
          "error",
          ...restrictedProperties,
          ...["toLocaleString", "toLocaleDateString", "toLocaleTimeString"].map(
            (property) => ({
              property,
              message:
                "Please use a function from `@/wab/shared/utils/date-utils` (or add one there) to format dates. For numbers, use Intl.NumberFormat.",
            }),
          ),
          ...["DateTimeFormat", "RelativeTimeFormat"].map((property) => ({
            object: "Intl",
            property,
            message:
              "Please use a function from `@/wab/shared/utils/date-utils` (or add one there) to format dates. For the local time zone, use localTimeZone().",
          })),
        ],
        "no-shadow": "off",
        "no-extra-boolean-cast": "off",
        "typescript/no-floating-promises": ["error", {}],
        "typescript/no-misused-promises": [
          "error",
          {
            checksVoidReturn: {
              attributes: false,
              arguments: false,
              inheritedMethods: false,
            },
          },
        ],
        "no-unused-vars": [
          "warn",
          {
            argsIgnorePattern: "^_",
            varsIgnorePattern: "^_",
            caughtErrors: "none",
            caughtErrorsIgnorePattern: "^_",
          },
        ],
        "no-inner-declarations": "off",
        "no-empty-function": "warn",
        "typescript/no-empty-object-type": [
          "warn",
          { allowObjectTypes: "always" },
        ],
        "typescript/no-misused-spread": "error",
        "typescript/no-non-null-asserted-optional-chain": "warn",
        "typescript/ban-ts-comment": "warn",
        "import-js/no-extraneous-dependencies": [
          "error",
          {
            devDependencies: testFiles,
          },
        ],
        // The plugin resolves `rootDir` against the cwd, so run oxlint from
        // the repo root (as `lint-all` and lint-staged do).
        "no-relative-import-paths/no-relative-import-paths": [
          "error",
          {
            rootDir: "platform/wab/src",
            prefix: "@",
          },
        ],
      },
    },
    {
      files: serverFiles,
      excludeFiles: testFiles,
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: restrictedImportPaths,
            patterns: [
              noClientImports,
              noTestImportPattern,
              noAntdLibPattern,
              {
                group: ["mobx"],
                message:
                  "Files in `server/` can only import mobx from `shared/import-mobx` or use `import type`",
              },
            ],
          },
        ],
      },
    },
    {
      files: clientFiles,
      excludeFiles: testFiles,
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: restrictedImportPaths,
            patterns: [noServerImports, noTestImportPattern, noAntdLibPattern],
          },
        ],
      },
    },
    {
      files: ["platform/wab/src/**/*.ts", "platform/wab/src/**/*.tsx"],
      excludeFiles: [...clientFiles, ...serverFiles, ...testFiles],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: restrictedImportPaths,
            patterns: [
              noClientImports,
              noServerImports,
              noTestImportPattern,
              noAntdLibPattern,
              {
                group: ["mobx"],
                message:
                  "Server files (not in `client/` folder) can only import mobx from `shared/import-mobx` or use `import type`",
                allowTypeImports: true,
              },
            ],
          },
        ],
      },
    },
    {
      files: ["platform/wab/src/**/*.ts", "platform/wab/src/**/*.tsx"],
      // Files allowed to import from internalFiles. Includes files which are overlay targets,
      // since they are replaced in the public sync.
      excludeFiles: [...testFiles, ...internalFiles, ...overlayTargets],
      rules: {
        // ESLint's rule, so that it doesn't replace the native rule's patterns above.
        "eslint-js/no-restricted-imports": [
          "error",
          {
            patterns: [noEnterpriseImportPattern],
          },
        ],
      },
    },

    {
      files: testFiles,
      rules: {
        // Tests may use `_testonly`.
        "eslint-js/no-restricted-syntax": ["error", ...restrictedSyntaxRules],
      },
    },

    {
      files: ["packages/cli/src/**/*.ts", "packages/cli/src/**/*.tsx"],
      excludeFiles: testFiles,
      rules: {
        "no-restricted-properties": [
          "error",
          {
            object: "process",
            property: "exit",
            message:
              "CLI can be used as a library. Please throw Error or HandledError instead.",
          },
          {
            object: "console",
            message:
              "Please use `logger` so that consumers of the library can control logging.",
          },
        ],
        "eslint-js/no-restricted-syntax": [
          "error",
          ...productionSyntaxRules,
          {
            selector:
              "Identifier[name=/^(existsSync|readFileSync|renameSync|unlinkSync|writeFileSync)$/]",
          },
        ],
      },
    },

    {
      files: ["packages/loader-nextjs/**/*"],
      rules: {
        "react/rules-of-hooks": "error",
        "react/exhaustive-deps": "warn",
      },
    },
  ],
  plugins: ["typescript", "react"],
  settings: {
    "import/resolver": { typescript: true, node: true },
  },
  jsPlugins: [
    // ESLint rules that oxlint doesn't implement natively.
    { name: "eslint-js", specifier: "oxlint-plugin-eslint" },
    { name: "import-js", specifier: "eslint-plugin-import" },
    "eslint-plugin-no-relative-import-paths",
  ],
  // Only the rules listed above are enabled.
  categories: { correctness: "off" },
  options: { typeAware: true },
  globals: {
    globalThis: "readonly",
    analytics: "readonly",
    SocketIOClient: "readonly",
    JSX: "readonly",
    JQuery: "readonly",
    cy: "readonly",
    // Provided by vitest's `globals: true`.
    afterAll: "readonly",
    afterEach: "readonly",
    beforeAll: "readonly",
    beforeEach: "readonly",
    describe: "readonly",
    expect: "readonly",
    it: "readonly",
    test: "readonly",
    vi: "readonly",
  },
});
