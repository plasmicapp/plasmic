import { dataTokenTypes } from "@/wab/commons/DataToken";
import { tokenTypes } from "@/wab/commons/StyleToken";
import { VARIANT_COMBO_KEY_SEPARATOR } from "@/wab/shared/Variants";
import { dataQueryArgSchema } from "@/wab/shared/copilot/dynamic-value-input";
import { JsonValue } from "@/wab/shared/core/lang";
import {
  STATE_ACCESS_TYPES,
  STATE_VARIABLE_TYPES,
} from "@/wab/shared/core/states";
import { z } from "zod";

/**
 * The schema every AI tool returns: the serialized resources it produced or
 * read, plus optional human-readable status messages.
 */
export function outputResultSchema(resultSchema: z.ZodTypeAny) {
  return z.object({
    __type: z.literal("OutputResult"),
    messages: z
      .array(z.string())
      .optional()
      .describe("Human-readable status messages from the tool, if any."),
    results: z
      .array(resultSchema)
      .describe(
        "Serialized resources. In JSON, `__type` is present only where it distinguishes union members.",
      ),
  });
}

/**
 * Build the `OutputResult` envelope a tool returns: the resources it produced or
 * read, plus optional human-readable status messages.
 */
export function outputResult<T extends ReadResultJson>(
  results: T[],
  messages?: string[],
): { __type: "OutputResult"; messages?: string[]; results: T[] } {
  return {
    __type: "OutputResult",
    ...(messages && messages.length > 0 ? { messages } : {}),
    results,
  };
}

/** Build the canonical JSON model for an invalid/missing resource. */
export function serializeInvalidResource(
  uuid: string,
  type: InvalidResourceJson["type"],
  message: string,
): InvalidResourceJson {
  return { __type: "InvalidResource", type, uuid, message };
}

/** Any standalone resource that `read` can return. */
export function readResultSchema() {
  return z.discriminatedUnion("__type", [
    projectSchema(),
    componentSchema(),
    elementSchema(),
    tokenSchema(),
    dataTokenSchema(),
    mixinSchema(),
    animationSchema(),
    themeSchema(),
    dataContextSchema(),
    globalVariantGroupSchema(),
    invalidResourceSchema(),
  ]);
}
export type ReadResultJson = z.infer<ReturnType<typeof readResultSchema>>;

export function themeResultSchema() {
  return z.discriminatedUnion("__type", [
    themeSchema(),
    invalidResourceSchema(),
  ]);
}

export function globalVariantGroupResultSchema() {
  return z.discriminatedUnion("__type", [
    globalVariantGroupSchema(),
    invalidResourceSchema(),
  ]);
}

export function componentResultSchema() {
  return z.discriminatedUnion("__type", [
    componentSchema(),
    invalidResourceSchema(),
  ]);
}

export function tokenResultSchema() {
  return z.discriminatedUnion("__type", [
    tokenSchema(),
    invalidResourceSchema(),
  ]);
}

export function dataTokenResultSchema() {
  return z.discriminatedUnion("__type", [
    dataTokenSchema(),
    invalidResourceSchema(),
  ]);
}

export function mixinResultSchema() {
  return z.discriminatedUnion("__type", [
    mixinSchema(),
    invalidResourceSchema(),
  ]);
}

export function animationResultSchema() {
  return z.discriminatedUnion("__type", [
    animationSchema(),
    invalidResourceSchema(),
  ]);
}

/** Resources a project owns, keyed by section. */
function projectResourcesSchema() {
  return z.object({
    components: z
      .array(componentSummarySchema())
      .optional()
      .describe("Components, when requested."),
    globalVariantGroups: z
      .array(globalVariantGroupSchema())
      .optional()
      .describe("Global variant groups, when requested."),
    tokens: z
      .array(tokenSchema())
      .optional()
      .describe("Style tokens, when requested."),
    dataTokens: z
      .array(dataTokenSchema())
      .optional()
      .describe("Data tokens, when requested."),
    mixins: z
      .array(mixinSchema())
      .optional()
      .describe("Mixins / style presets, when requested."),
    animations: z
      .array(animationSummarySchema())
      .optional()
      .describe("Animation sequences, when requested."),
    images: z
      .array(imageSchema())
      .optional()
      .describe("Images, when requested."),
    icons: z.array(iconSchema()).optional().describe("Icons, when requested."),
    themes: z
      .array(themeSchema())
      .optional()
      .describe("Themes / default styles (active or all), when requested."),
  });
}

export function projectSchema() {
  return z.object({
    __type: z.literal("Project"),
    id: z.string().describe("Project id."),
    screenBreakpoints: z
      .array(screenBreakpointSchema())
      .optional()
      .describe("Active screen breakpoints, when requested."),
    ...projectResourcesSchema().shape,
    dataQueryFunctions: dataQueryFunctionsSchema()
      .optional()
      .describe(
        "Installed and installable custom functions usable by createDataQuery/updateDataQuery, when requested.",
      ),
    importedProjects: z
      .array(importedProjectSchema())
      .describe(
        "Imported (direct dependency) projects; always included. Each lists its own resources under the same keys as this project.",
      ),
  });
}
export type ProjectJson = z.infer<ReturnType<typeof projectSchema>>;

/**
 * Project-listing entry: the full component minus its heavy nested fields, with
 * pageMeta reduced to just its path.
 */
export function componentSummarySchema() {
  return componentSchema()
    .omit({
      props: true,
      variantGroups: true,
      variants: true,
      states: true,
      baseVariantTplTree: true,
      variantSettings: true,
      pageMeta: true,
    })
    .extend({
      pageMeta: pageMetaSchema()
        .pick({ __type: true, path: true })
        .optional()
        .describe("Page route, present for pages."),
    });
}
export type ComponentSummaryJson = z.infer<
  ReturnType<typeof componentSummarySchema>
>;

export function componentSchema() {
  return z.object({
    __type: z.literal("Component"),
    name: z.string().describe("Component name."),
    uuid: z.string().describe("Component UUID."),
    type: z
      .enum(["plain", "page", "code", "frame"])
      .describe("Component kind."),
    pageMeta: pageMetaSchema()
      .optional()
      .describe("Page metadata, present for pages."),
    fromProject: z
      .string()
      .optional()
      .describe("Imported project id, present only for imported components."),
    props: z
      .array(propSchema())
      .describe("Component props (non-variant params)."),
    variantGroups: z
      .array(componentVariantGroupSchema())
      .describe("Variant groups; their variants are listed under variants."),
    variants: z
      .array(variantDefSchema())
      .describe("Component variant definitions."),
    states: z
      .array(stateSchema())
      .optional()
      .describe("Component state variables ($state), when any exist."),
    dataQueries: z
      .array(dataQuerySchema())
      .optional()
      .describe("Data queries (`$q.*`) defined on this component/page."),
    legacyDataQueries: z
      .array(legacyDataQuerySchema())
      .optional()
      .describe(
        "Legacy integration data queries (`$queries.*`) defined on this component/page.",
      ),
    baseVariantTplTree: z
      .string()
      .describe("Base-variant tpl tree as HTML markup."),
    variantSettings: z
      .array(variantOverrideSchema())
      .optional()
      .describe("Style/attr overrides per variant combination."),
    interactions: z
      .array(interactionSchema())
      .optional()
      .describe("Element interactions (event handler steps), when any exist."),
  });
}
export type ComponentJson = z.infer<ReturnType<typeof componentSchema>>;

export function interactionSchema() {
  return z.object({
    __type: z.literal("Interaction"),
    uuid: z.string().describe("Interaction UUID."),
    name: z
      .string()
      .describe(
        "Step name; later steps in the same handler read this step's result as $steps.<name>.",
      ),
    elementUuid: z
      .string()
      .describe("UUID of the element the handler is attached to."),
    eventName: z
      .string()
      .describe('Event that triggers the handler (e.g. "onClick").'),
    actionName: z
      .string()
      .describe(
        'Action kind; "customFunction" is a Run-code step and carries `code`. Other kinds are Studio-built actions and carry structured args.',
      ),
    code: z
      .string()
      .optional()
      .describe("JS body, present for Run-code steps."),
    args: z
      .record(z.string(), z.any())
      .optional()
      .describe(
        "Structured arguments of Studio-built actions, keyed by argument name.",
      ),
    conditionalMode: z
      .enum(["never", "expression"])
      .optional()
      .describe(
        'Present when the step does not always run: "never" (disabled) or "expression" (gated by `condition`).',
      ),
    condition: z
      .union([z.any(), exprSchema()])
      .optional()
      .describe(
        'The run-when expression, present when conditionalMode is "expression": the typed value when statically known, otherwise a serialized dynamic expression.',
      ),
  });
}
export type InteractionJson = z.infer<ReturnType<typeof interactionSchema>>;

/** A `$q.<varName>` data query (the modern server-side query). */
export function dataQuerySchema() {
  return z.object({
    __type: z.literal("DataQuery"),
    name: z.string().describe("Query name."),
    uuid: z.string().describe("Query UUID."),
    reference: z
      .string()
      .describe("How to reference the result in bindings, e.g. `$q.myQuery`."),
    kind: z
      .enum(["customCode", "function", "empty"])
      .describe(
        "How the query is defined: `customCode` (inline expression), `function` (a bound custom function), or `empty` (not yet configured).",
      ),
    code: z
      .string()
      .optional()
      .describe("Inline expression, present when kind is `customCode`."),
    functionId: z
      .string()
      .optional()
      .describe(
        "Bound custom-function id, present when kind is `function` (absent if the function ref is dangling).",
      ),
    args: z
      .array(dataQueryArgSchema())
      .optional()
      .describe("Function call arguments, present when kind is `function`."),
  });
}
export type DataQueryJson = z.infer<ReturnType<typeof dataQuerySchema>>;

/** A legacy `$queries.<varName>` integration data query. */
export function legacyDataQuerySchema() {
  return z.object({
    __type: z.literal("LegacyDataQuery"),
    name: z.string().describe("Query name."),
    uuid: z.string().describe("Query UUID."),
    reference: z
      .string()
      .describe(
        "How to reference the result in bindings, e.g. `$queries.myQuery`.",
      ),
    op: dataSourceOpSchema()
      .optional()
      .describe("The integration operation this query runs, if configured."),
    references: z
      .number()
      .describe(
        "Number of places that may reference this query: bindings in its own " +
          "component (a dynamic access like `$queries[someVar]` counts toward " +
          "every query), plus query invalidations anywhere in the project.",
      ),
    migratable: z
      .boolean()
      .describe(
        "Whether this query can be migrated to a modern `$q` data query.",
      ),
    migrationBlockers: z
      .array(z.string())
      .optional()
      .describe(
        "Why it can't be migrated. Report these to the user instead of attempting the migration.",
      ),
    migrationWarnings: z
      .array(z.string())
      .optional()
      .describe(
        "Caveats that don't prevent the migration. Report these to the user after migrating.",
      ),
  });
}
export type LegacyDataQueryJson = z.infer<
  ReturnType<typeof legacyDataQuerySchema>
>;

export function dataSourceOpSchema() {
  return z.object({
    __type: z.literal("DataSourceOp"),
    sourceId: z.string().describe("Integration (data source) id."),
    sourceName: z
      .string()
      .optional()
      .describe("Integration display name, if resolvable."),
    sourceType: z
      .string()
      .optional()
      .describe("Integration type, e.g. `postgres`, `http`."),
    baseUrl: z
      .string()
      .optional()
      .describe(
        "Public base URL for HTTP/GraphQL integrations. Reduced to the host when not " +
          "migratable, since a base URL can have credentials.",
      ),
    defaultHeaders: z
      .record(z.string(), z.string())
      .optional()
      .describe(
        "Headers the integration sends with every request. A migrated query " +
          "must send them itself: merge them into `opts.headers`, with the " +
          "op's own `headers` arg winning on conflict.",
      ),
    opName: z.string().describe("Operation name."),
    opLabel: z
      .string()
      .optional()
      .describe("Human-readable operation label, if known."),
    opId: z.string().describe("Operation id."),
    roleId: z
      .string()
      .optional()
      .describe("Required role id, if access-controlled."),
    cacheKey: z.string().optional().describe("Cache key expression, if set."),
    args: z
      .array(dataSourceOpArgSchema())
      .describe("Operation arguments (templated fields)."),
  });
}
export type DataSourceOpJson = z.infer<ReturnType<typeof dataSourceOpSchema>>;

export function dataSourceOpArgSchema() {
  return z.object({
    __type: z.literal("DataSourceOpArg"),
    name: z.string().describe("Argument (template field) name."),
    fieldType: z.string().describe("Argument field type."),
    value: z.string().describe("Bound value."),
  });
}
export type DataSourceOpArgJson = z.infer<
  ReturnType<typeof dataSourceOpArgSchema>
>;

export function pageMetaSchema() {
  return z.object({
    __type: z.literal("PageMeta"),
    path: z.string().optional().describe("Route path."),
    params: z
      .record(z.string(), z.string())
      .optional()
      .describe("Default values for path params."),
    query: z
      .record(z.string(), z.string())
      .optional()
      .describe("Default values for query params."),
    title: z.string().optional().describe("Page title / og:title."),
    description: z
      .string()
      .optional()
      .describe("Meta description for SEO and social previews."),
    canonical: z.string().optional().describe("Canonical URL."),
    openGraphImage: z
      .string()
      .optional()
      .describe(
        "Open Graph image URL, or a project image as var(--image-<uuid>).",
      ),
  });
}
export type PageMetaJson = z.infer<ReturnType<typeof pageMetaSchema>>;

export function propSchema() {
  return z.object({
    __type: z.literal("Prop"),
    name: z.string().describe("Prop name."),
    uuid: z.string().describe("Prop UUID."),
    type: z
      .string()
      .describe(
        'Prop type, e.g. "text", "boolean", "number", "href", "enum", or a variant-group options string.',
      ),
    options: z
      .array(
        z.object({
          label: z.string(),
          value: z.union([z.string(), z.number(), z.boolean()]),
        }),
      )
      .optional()
      .describe(
        "Allowed values, present for enum/choice props. An option with no label of its own shows its value as the label.",
      ),
    default: z
      .union([z.any(), exprSchema()])
      .optional()
      .describe(
        "Default value: the real typed value when statically known, otherwise a serialized dynamic expression.",
      ),
  });
}
export type PropJson = z.infer<ReturnType<typeof propSchema>>;

export function stateSchema() {
  return z.object({
    __type: z.literal("State"),
    name: z
      .string()
      .describe(
        'Variable name, as accessed via `$state` (implicit states use a dotted path, e.g. "myInput.value").',
      ),
    uuid: z
      .string()
      .describe("State UUID (the UUID of the state's value param)."),
    variableType: z
      .enum(STATE_VARIABLE_TYPES)
      .describe('Value type. "variant" states back a component variant group.'),
    accessType: z
      .enum(STATE_ACCESS_TYPES)
      .describe(
        "private: internal only; readonly: parent components can read it; writable: exposed as a prop (controlled-component style).",
      ),
    initialValue: z
      .union([z.any(), exprSchema()])
      .optional()
      .describe(
        "Initial value: the real typed value when statically known, otherwise a serialized dynamic expression.",
      ),
    onChangeProp: z
      .string()
      .optional()
      .describe(
        "Change-handler prop name, present for public (non-private) states.",
      ),
    elementUuid: z
      .string()
      .optional()
      .describe(
        "Present for implicit states: UUID of the element (component instance or input tag) whose state this mirrors.",
      ),
  });
}
export type StateJson = z.infer<ReturnType<typeof stateSchema>>;

/**
 * A dynamic expression, serialized structurally.
 */
export type ExprJson =
  | CustomCodeExprJson
  | ObjectPathExprJson
  | TemplatedStringExprJson
  | ImageAssetRefExprJson
  | StyleTokenRefExprJson
  | VarRefExprJson
  | VariantsRefExprJson
  | TplRefExprJson
  | PageHrefExprJson
  | FunctionArgExprJson
  | FunctionExprJson
  | CollectionExprJson;

/** A serialized arg value: plain JSON when statically known, else structural. */
export type ExprValueJson = JsonValue | ExprJson;

export type VarRefExprJson = {
  __type: "VarRef";
  name: string;
};
export type VariantsRefExprJson = {
  __type: "VariantsRef";
  variants: string[];
};
export type TplRefExprJson = {
  __type: "TplRef";
  elementUuid: string;
};
export type PageHrefExprJson = {
  __type: "PageHref";
  pageUuid: string;
  pageName: string;
};
export type FunctionArgExprJson = {
  __type: "FunctionArg";
  argName: string;
  value?: ExprValueJson;
};
export type FunctionExprJson = {
  __type: "FunctionExpr";
  argNames: string[];
  code?: string;
};
export type CollectionExprJson = (ExprValueJson | null)[];

export type CustomCodeExprJson = {
  __type: "CustomCode";
  code: string;
  fallback?: ExprJson;
};
export type ObjectPathExprJson = {
  __type: "ObjectPath";
  path: (string | number)[];
  fallback?: ExprJson;
};
export type TemplatedStringExprJson = {
  __type: "TemplatedString";
  text: (string | CustomCodeExprJson | ObjectPathExprJson)[];
};
export type ImageAssetRefExprJson = {
  __type: "ImageAssetRef";
  uuid: string;
  name: string;
};
export type StyleTokenRefExprJson = {
  __type: "StyleTokenRef";
  uuid: string;
  name: string;
};

// Single instances so the recursive `z.lazy` reference below resolves to the
// same object every time. Otherwise, zod-to-json-schema can't detect
// recursion.
const fallbackSchema: z.ZodType<
  CustomCodeExprJson | ObjectPathExprJson | TemplatedStringExprJson | undefined
> = z
  .lazy(() => exprSchema())
  .optional()
  .describe("Fallback expression used when evaluation fails.");

const customCodeExprSchema = z.object({
  __type: z.literal("CustomCode"),
  code: z.string().describe("JS expression over $-vars."),
  fallback: fallbackSchema,
});
const objectPathExprSchema = z.object({
  __type: z.literal("ObjectPath"),
  path: z
    .array(z.union([z.string(), z.number()]))
    .describe(
      'Member-access path, e.g. ["$ctx", "params", "slug"] for $ctx.params.slug.',
    ),
  fallback: fallbackSchema,
});
const templatedStringExprSchema = z.object({
  __type: z.literal("TemplatedString"),
  text: z
    .array(z.union([z.string(), customCodeExprSchema, objectPathExprSchema]))
    .describe("Interleaved literal strings and expression parts."),
});
const exprSchemaSingleton = z.discriminatedUnion("__type", [
  customCodeExprSchema,
  objectPathExprSchema,
  templatedStringExprSchema,
]);

export function exprSchema() {
  return exprSchemaSingleton;
}

export function componentVariantGroupSchema() {
  return z.object({
    __type: z.literal("VariantGroup"),
    name: z.string(),
    uuid: z.string(),
    type: z.enum(["single", "multi", "toggle"]),
  });
}
export type ComponentVariantGroupJson = z.infer<
  ReturnType<typeof componentVariantGroupSchema>
>;

export function variantDefSchema() {
  return z.discriminatedUnion("__type", [
    componentVariantDefSchema(),
    rootCodeComponentVariantDefSchema(),
  ]);
}
export type VariantDefJson = z.infer<ReturnType<typeof variantDefSchema>>;

export function componentVariantDefSchema() {
  return z.object({
    __type: z.literal("ComponentVariant"),
    variant: variantSchema().describe("Variant identity."),
    group: z.string().optional().describe("Owning variant group name."),
  });
}

export function rootCodeComponentVariantDefSchema() {
  return z.object({
    __type: z.literal("RootCodeComponentVariant"),
    key: z.string().describe("Registered variant key."),
    displayName: z.string().describe("Display name shown in the studio."),
  });
}

export function variantOverrideSchema() {
  return z.object({
    __type: z.literal("VariantOverride"),
    variantCombo: z
      .string()
      .describe(
        `Variant uuids joined by "${VARIANT_COMBO_KEY_SEPARATOR}"; uuids not listed in variants are global variants (named in the project read). "" for element states on the base variant.`,
      ),
    elements: z
      .array(elementOverrideSchema())
      .describe("Per-element overrides activated by these variants."),
  });
}
export type VariantOverrideJson = z.infer<
  ReturnType<typeof variantOverrideSchema>
>;

/** A single element's style/attr overrides under one variant. */
export function elementOverrideSchema() {
  return z.object({
    __type: z.literal("ElementOverride"),
    uuid: z.string().describe("Target element (TplNode) UUID."),
    pseudoSelectors: z
      .array(z.string())
      .optional()
      .describe("The element's own states these overrides apply in."),
    styles: z
      .record(z.string(), z.string())
      .optional()
      .describe("CSS property overrides for this element under this variant."),
    attrs: z
      .record(z.string(), z.string())
      .optional()
      .describe(
        "HTML attribute overrides for this element under this variant.",
      ),
  });
}
export type ElementOverrideJson = z.infer<
  ReturnType<typeof elementOverrideSchema>
>;

/** A standalone element read (a tpl subtree). */
export function elementSchema() {
  return z.object({
    __type: z.literal("Element"),
    baseVariantTplTree: z
      .string()
      .describe("The element's subtree as HTML markup."),
  });
}
export type ElementJson = z.infer<ReturnType<typeof elementSchema>>;

export function tokenSchema() {
  return z.object({
    __type: z.literal("Token"),
    name: z.string().describe("Token name."),
    uuid: z.string().describe("Token UUID."),
    type: z
      .enum(tokenTypes)
      .describe("Token type, determining which CSS properties it applies to."),
    value: tokenValuesSchema().describe(
      "Token values: base value (+ resolved alias) and per-variant values.",
    ),
    override: z
      .object({
        __type: z.literal("TokenOverride"),
        value: tokenValuesSchema().describe("Override values."),
      })
      .optional()
      .describe("Local override of this imported/registered token."),
  });
}
export type TokenJson = z.infer<ReturnType<typeof tokenSchema>>;

export function dataTokenSchema() {
  return z.object({
    __type: z.literal("DataToken"),
    name: z.string().describe("Data token name."),
    uuid: z.string().describe("Data token UUID."),
    type: z.enum(dataTokenTypes).describe("Value type."),
    value: z
      .string()
      .describe(
        'Raw text for "string", a numeric literal for "number", a JS expression for "code".',
      ),
    reference: z
      .string()
      .describe(
        "Identifier that dynamic values use to read the token, e.g. `{{ $dataTokens_abcde_apiUrl }}`.",
      ),
    fromProject: z
      .string()
      .optional()
      .describe("Imported project id, present only for imported tokens."),
  });
}
export type DataTokenJson = z.infer<ReturnType<typeof dataTokenSchema>>;

/** A token's values: base value (+ resolved alias) and per-variant values. */
export function tokenValuesSchema() {
  return z.object({
    __type: z.literal("TokenValues"),
    value: z
      .string()
      .optional()
      .describe("Base CSS value or `var(--token-...)`."),
    resolvedValue: z
      .string()
      .optional()
      .describe(
        "Dereferenced value, present only when `value` is a token ref.",
      ),
    variantedValues: z
      .array(variantedValueSchema())
      .optional()
      .describe("Per-global-variant values."),
  });
}
export type TokenValuesJson = z.infer<ReturnType<typeof tokenValuesSchema>>;

/** A per-global-variant value override. */
export function variantedValueSchema() {
  return z.object({
    __type: z.literal("VariantedValue"),
    variantUuid: z.string(),
    value: z.string(),
    resolvedValue: z
      .string()
      .optional()
      .describe(
        "Dereferenced value, present only when `value` is a token ref.",
      ),
  });
}
export type VariantedValueJson = z.infer<
  ReturnType<typeof variantedValueSchema>
>;

function mixinSchema() {
  return z.object({
    __type: z.literal("Mixin"),
    name: z.string().describe("Mixin name."),
    uuid: z.string().describe("Mixin UUID."),
    styles: z
      .record(z.string(), z.string())
      .describe("Base CSS properties, keyed by CSS property name."),
    preview: z
      .string()
      .optional()
      .describe("Sample content shown in the mixin's preview swatch."),
    variantedStyles: z
      .array(variantedStyleSchema())
      .optional()
      .describe("Per-global-variant style overrides."),
  });
}
export type MixinJson = z.infer<ReturnType<typeof mixinSchema>>;

export function themeSchema() {
  return z.object({
    __type: z.literal("Theme"),
    uuid: z.string().describe("Theme UUID."),
    active: z
      .boolean()
      .describe(
        "Whether this theme is active in the current project. At most one theme is active.",
      ),
    fromProject: z
      .string()
      .optional()
      .describe(
        "Imported project id, present only for imported themes. Imported themes can be activated but not edited.",
      ),
    styles: z
      .array(themeStyleSchema())
      .describe(
        'Default style entries: the base typography entry (selector "") plus per-tag entries (e.g. "h1", "a:hover").',
      ),
  });
}
export type ThemeJson = z.infer<ReturnType<typeof themeSchema>>;

export function themeStyleSchema() {
  return z.object({
    __type: z.literal("ThemeStyle"),
    selector: z
      .string()
      .describe(
        'What this entry styles: "" for base typography (all text), an HTML tag (e.g. "h1"), or a tag plus pseudo-class (e.g. "a:hover").',
      ),
    styles: z
      .record(z.string(), z.string())
      .describe("Base CSS property values."),
    variantedStyles: z
      .array(variantedStyleSchema())
      .optional()
      .describe(
        "Per-global-variant style overrides (e.g. per screen breakpoint).",
      ),
  });
}
export type ThemeStyleJson = z.infer<ReturnType<typeof themeStyleSchema>>;

export function variantedStyleSchema() {
  return z.object({
    __type: z.literal("VariantedStyle"),
    variantUuid: z.string(),
    styles: z.record(z.string(), z.string()),
  });
}
export type VariantedStyleJson = z.infer<
  ReturnType<typeof variantedStyleSchema>
>;

export function animationSchema() {
  return z.object({
    __type: z.literal("Animation"),
    name: z.string().describe("Animation name."),
    uuid: z.string().describe("Animation UUID."),
    keyframesRule: z
      .string()
      .optional()
      .describe("Full CSS @keyframes rule (omitted in minimal listings)."),
  });
}
export type AnimationJson = z.infer<ReturnType<typeof animationSchema>>;

/** Project-listing entry: the animation minus its keyframes body. */
export function animationSummarySchema() {
  return animationSchema().omit({ keyframesRule: true });
}
export type AnimationSummaryJson = z.infer<
  ReturnType<typeof animationSummarySchema>
>;

export function imageSchema() {
  return z.object({
    __type: z.literal("Image"),
    name: z.string().describe("Image name."),
    uuid: z
      .string()
      .describe("Image asset UUID, referenced as var(--image-<uuid>)."),
    description: z
      .string()
      .optional()
      .describe("What the image shows, and its default alt text."),
  });
}
export type ImageJson = z.infer<ReturnType<typeof imageSchema>>;

export function iconSchema() {
  return z.object({
    __type: z.literal("Icon"),
    name: z.string().describe("Icon name."),
    uuid: z
      .string()
      .describe("Icon asset UUID, referenced as var(--image-<uuid>)."),
  });
}
export type IconJson = z.infer<ReturnType<typeof iconSchema>>;

export function invalidResourceSchema() {
  return z.object({
    __type: z.literal("InvalidResource"),
    type: z
      .enum([
        "Component",
        "Token",
        "DataToken",
        "Mixin",
        "Element",
        "Variant",
        "VariantedValue",
        "VariantGroup",
        "Animation",
        "Prop",
        "State",
        "Interaction",
        "DataContext",
        "Theme",
        "ThemeStyle",
      ])
      .describe(
        "Kind of resource that could not be found (matches its __type).",
      ),
    uuid: z.string().describe("The requested (missing) resource UUID."),
    message: z.string().describe("Human-readable explanation."),
  });
}
export type InvalidResourceJson = z.infer<
  ReturnType<typeof invalidResourceSchema>
>;

/**
 * The runtime data available to dynamic values / custom code at a component or
 * page root (`scope: "root"`) or at a specific element (`scope: "element"`).
 * The env is walked into a tree of typed `DataPath` nodes: `$props`, `$state`,
 * `$ctx`, `$queries`, `$q`, etc. and their nested fields.
 */
export function dataContextSchema() {
  return z.object({
    __type: z.literal("DataContext"),
    componentUuid: z
      .string()
      .describe("UUID of the component/page the context was read from."),
    scope: z
      .enum(["root", "element"])
      .describe(
        "`root` for the component/page-level context, `element` for a specific element's context.",
      ),
    elementUuid: z
      .string()
      .optional()
      .describe("UUID of the element, present only for `element` scope."),
    paths: z
      .array(dataPathSchema())
      .describe(
        "Top-level data paths available in this context (e.g. $props, $state, $queries, $q, $ctx).",
      ),
  });
}
export type DataContextJson = z.infer<ReturnType<typeof dataContextSchema>>;

/**
 * One node in a data-context tree: a named path with its variable type and,
 * for primitives, a short stringified preview. Objects/arrays nest via
 * `children`; oversized or cyclic branches are flagged `truncated`. A synthetic
 * `name: "…"` node marks where sibling keys/items were omitted for size.
 */
export type DataPathJson = {
  __type: "DataPath";
  name: string;
  type?: string;
  label?: string;
  value?: string;
  length?: number;
  truncated?: boolean;
  reason?: string;
  omittedCount?: number;
  children?: DataPathJson[];
};

// Single instance so the recursive `z.lazy` reference below resolves to the same
// object every time. Otherwise zod-to-json-schema can't detect recursion.
let dataPathSchemaSingleton: z.ZodType<DataPathJson> | undefined;

export function dataPathSchema(): z.ZodType<DataPathJson> {
  if (dataPathSchemaSingleton) {
    return dataPathSchemaSingleton;
  }
  dataPathSchemaSingleton = z.object({
    __type: z.literal("DataPath"),
    name: z
      .string()
      .describe("Path segment: an object key, array index, or `…` marker."),
    type: z
      .string()
      .optional()
      .describe(
        'Variable type, e.g. "string", "number", "boolean", "object", "array", "react-element", "function". Absent on `…` markers.',
      ),
    label: z
      .string()
      .optional()
      .describe("Human-friendly label from the data-picker metadata, if any."),
    value: z
      .string()
      .optional()
      .describe(
        "Short JSON-encoded preview of a primitive value (may be truncated).",
      ),
    length: z
      .number()
      .optional()
      .describe("Number of items, present for arrays."),
    truncated: z
      .boolean()
      .optional()
      .describe("True when this branch was cut off (depth, size, or cycle)."),
    reason: z
      .string()
      .optional()
      .describe('Why the branch was truncated, e.g. "circular".'),
    omittedCount: z
      .number()
      .optional()
      .describe("Number of omitted sibling keys/items, on a `…` marker."),
    children: z
      .array(z.lazy(() => dataPathSchema()))
      .optional()
      .describe("Nested paths, present for non-empty objects and arrays."),
  }) as z.ZodType<DataPathJson>;
  return dataPathSchemaSingleton;
}

export function screenBreakpointSchema() {
  return z.object({
    __type: z.literal("ScreenBreakpoint"),
    name: z.string().describe("Breakpoint variant name."),
    uuid: z.string().describe("Breakpoint variant UUID."),
    minWidth: z.number().optional().describe("Min width in px, if set."),
    maxWidth: z.number().optional().describe("Max width in px, if set."),
  });
}
export type ScreenBreakpointJson = z.infer<
  ReturnType<typeof screenBreakpointSchema>
>;

export function globalVariantGroupSchema() {
  return z.object({
    __type: z.literal("GlobalVariantGroup"),
    name: z.string().describe("Global variant group name."),
    uuid: z.string().describe("Global variant group UUID."),
    variants: z.array(variantSchema()).describe("Variants in this group."),
  });
}
export type GlobalVariantGroupJson = z.infer<
  ReturnType<typeof globalVariantGroupSchema>
>;

/** A variant identity (name + uuid). */
export function variantSchema() {
  return z.object({
    __type: z.literal("Variant"),
    name: z
      .string()
      .describe(
        "Variant name; for interaction variants, the activating selectors; for registered variants, their keys.",
      ),
    uuid: z.string().describe("Variant UUID."),
  });
}
export type VariantJson = z.infer<ReturnType<typeof variantSchema>>;

/** An imported (direct dependency) project and its resources. */
export function importedProjectSchema() {
  return z.object({
    __type: z.literal("ImportedProject"),
    id: z.string().describe("Imported project id."),
    name: z.string().describe("Imported project name."),
    ...projectResourcesSchema().shape,
  });
}

/** Custom functions usable in data queries: installed and installable. */
export function dataQueryFunctionsSchema() {
  return z.object({
    __type: z.literal("DataQueryFunctions"),
    installed: z
      .array(installedFunctionSchema())
      .describe("Custom functions already registered in the project."),
    installable: z
      .array(installableFunctionSchema())
      .describe(
        "Custom functions available from hostless packages not yet installed.",
      ),
  });
}
export type DataQueryFunctionsJson = z.infer<
  ReturnType<typeof dataQueryFunctionsSchema>
>;

export function installedFunctionSchema() {
  return z.object({
    __type: z.literal("InstalledFunction"),
    id: z
      .string()
      .describe("Stable function id, used to bind the function to a query."),
    displayName: z.string().optional(),
    namespace: z.string().optional(),
    importPath: z.string().optional(),
    description: z.string().optional(),
    isQuery: z.boolean(),
    isMutation: z.boolean(),
    params: z.array(functionParamSchema()).describe("Function parameters."),
  });
}
export type InstalledFunctionJson = z.infer<
  ReturnType<typeof installedFunctionSchema>
>;

/** One field of an object-typed param (e.g. the `url`/`method` inside `opts`). */
export function functionParamFieldSchema() {
  return z.object({
    __type: z.literal("FunctionParamField"),
    name: z.string(),
    type: z.string().describe("Field type tag."),
    displayName: z.string().optional(),
    description: z.string().optional(),
    required: z.boolean().optional(),
    options: z
      .string()
      .optional()
      .describe("Comma-separated choices, for choice fields."),
  });
}
export type FunctionParamFieldJson = z.infer<
  ReturnType<typeof functionParamFieldSchema>
>;

export function functionParamSchema() {
  return z.object({
    __type: z.literal("FunctionParam"),
    name: z.string(),
    type: z.string().describe("Param type tag."),
    displayName: z.string().optional(),
    description: z.string().optional(),
    required: z.boolean().optional(),
    defaultValue: z.string().optional(),
    options: z
      .string()
      .optional()
      .describe("Comma-separated choices, for choice params."),
    fields: z
      .array(functionParamFieldSchema())
      .optional()
      .describe(
        "For an object param: its nested fields. Pass the whole param as one " +
          'JSON literal, e.g. opts: \'{ "url": "https://...", "method": "GET" }\'.',
      ),
  });
}
export type FunctionParamJson = z.infer<ReturnType<typeof functionParamSchema>>;

export function installableFunctionSchema() {
  return z.object({
    __type: z.literal("InstallableFunction"),
    id: z
      .string()
      .describe(
        "Stable id used to install and bind via createDataQuery/updateDataQuery.",
      ),
    displayName: z.string(),
    packageProjectId: z.string().optional(),
    description: z.string().optional(),
  });
}
export type InstallableFunctionJson = z.infer<
  ReturnType<typeof installableFunctionSchema>
>;
