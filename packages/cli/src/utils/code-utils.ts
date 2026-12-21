import * as babel from "@babel/core";
import generate from "@babel/generator";
import * as parser from "@babel/parser";
import traverse, { Node } from "@babel/traverse";
import { ImportDeclaration } from "@babel/types";
import L from "lodash";
import { createRequire } from "module";
import type { Options } from "prettier";
import * as Prettier from "prettier";
import path from "upath";

import { getDataTokensResourcePath } from "../actions/sync-data-tokens";
import { getGlobalContextsResourcePath } from "../actions/sync-global-contexts";
import {
  fixComponentCssReferences,
  fixComponentImagesReferences,
} from "../actions/sync-images";
import { getProjectModuleResourcePath } from "../actions/sync-project-module";
import { getSplitsProviderResourcePath } from "../actions/sync-splits-provider";
import { getStyleTokensProviderResourcePath } from "../actions/sync-style-tokens-provider";
import { logger } from "../deps";
import { GLOBAL_SETTINGS } from "../globals";
import { HandledError } from "../utils/error";
import {
  CONFIG_FILE_NAME,
  CodeComponentConfig,
  ComponentConfig,
  CustomFunctionConfig,
  GlobalVariantGroupConfig,
  IconConfig,
  ImageConfig,
  PlasmicConfig,
  PlasmicContext,
  ProjectConfig,
} from "./config-utils";
import {
  existsBuffered,
  fileExists,
  makeFilePath,
  readFileText,
  stripExtension,
  writeFileContent,
  writeFileContentRaw,
} from "./file-utils";
import { assert, flatMap } from "./lang-utils";

export async function formatAsLocal(
  content: string,
  filePath: string,
  defaultOpts?: Options,
): Promise<string> {
  if (GLOBAL_SETTINGS.skipFormatting) {
    return content;
  }
  // TODO: we used to use resolveConfig.sync() to try to use local prettier,
  // but this ended up using unrelated prettier config higher up the stack,
  // which dangerously may remove unused imports like
  // createPlasmicElementProxy.  So we're going to stop for now until we find
  // a better solution, like maybe letting user specify a prettier config
  // file in plasmic.json
  // const opts = resolveConfig.sync() || defaultOpts;
  const opts: Options = {
    trailingComma: "none",
    ...defaultOpts,
    pluginSearchDirs: false,
  };
  opts.filepath = filePath;

  // Running Prettier multiple times may actually yield different results!
  // Here we run it twice, just to be safe... :-/
  const res = await Prettier.format(content, opts);
  const res2 = await Prettier.format(res, opts);
  return res2;
}

async function nodeToFormattedCode(
  n: Node,
  unformatted?: boolean,
  commentsToRemove?: Set<string>,
): Promise<string> {
  const c = generate(n, {
    retainLines: true,
    shouldPrintComment: (comment) =>
      !commentsToRemove || !commentsToRemove.has(comment),
  }).code;
  return unformatted
    ? c
    : await formatAsLocal(c, "/tmp/x.tsx", {
        arrowParens: "avoid",
      });
}

function findImportSpecifierWithAlias(
  importDecl: ImportDeclaration,
  local: string,
) {
  for (const spec of importDecl.specifiers) {
    if (spec.type === "ImportSpecifier" && spec.local.name === local) {
      return spec;
    }
  }
  return undefined;
}

function findImportDefaultSpecifier(importDecl: ImportDeclaration) {
  for (const spec of importDecl.specifiers) {
    if (spec.type === "ImportDefaultSpecifier") {
      return spec;
    }
  }
  return undefined;
}

export function ensureImportSpecifierWithAlias(
  decl: ImportDeclaration,
  imported: string,
  alias: string,
) {
  const existing = findImportSpecifierWithAlias(decl, alias);
  if (existing) {
    if (existing.imported.type === "Identifier") {
      existing.imported.name = imported;
    } else {
      existing.imported.value = imported;
    }
  } else {
    decl.specifiers = decl.specifiers.filter((specifier) => {
      if (
        specifier.type === "ImportDefaultSpecifier" &&
        specifier.local.name === alias
      ) {
        // If we are importing a default for a name that will collide with our
        // desired alias, then the default import is wrong and we skip it.
        return false;
      }
      return true;
    });
    decl.specifiers.push(
      babel.types.importSpecifier(
        babel.types.identifier(alias),
        babel.types.identifier(imported),
      ),
    );
  }
}

export function ensureImportDefaultSpecifier(
  decl: ImportDeclaration,
  defaultExport: string,
) {
  const existing = findImportDefaultSpecifier(decl);
  if (existing) {
    existing.local.name = defaultExport;
  } else {
    decl.specifiers.splice(
      0,
      0,
      babel.types.importDefaultSpecifier(babel.types.identifier(defaultExport)),
    );
  }
}

interface PlasmicImportSpec {
  id: string;
  type: PlasmicImportType;
  node: ImportDeclaration;
}

type PlasmicImportType =
  | "render"
  | "css"
  | "component"
  | "globalVariant"
  | "projectcss"
  | "defaultcss"
  | "icon"
  | "picture"
  | "codeComponent"
  | "codeComponentHelper"
  | "globalContext"
  | "customFunction"
  | "splitsProvider"
  | "styleTokensProvider"
  | "dataTokens"
  | "projectModule"
  | "rscClient"
  | "rscServer"
  | undefined;

const validJsIdentifierChars = [
  "\\u0621-\\u064A", // arabic
  "\\u3400-\\u4DB5", // chinese
  "\\u4E00-\\u9FCC", // chinese
  "\\u0400-\\u04FF", // cyrillic
  "\\u0370-\\u03ff", // greek
  "\\u1f00-\\u1fff", // greek
  "\\u0900-\\u097F", // hindi
  "\\u3041-\\u3094", // japanese
  "\\u30A1-\\u30FB", // japanese
  "\\u0E00-\\u0E7F", // thai
  "\\w",
  "-_",
];

function tryParsePlasmicImportSpec(node: Node) {
  const c = node.trailingComments?.[0];
  if (!c) {
    return undefined;
  }
  const m = c.value.match(
    // eslint-disable-next-line no-misleading-character-class
    new RegExp(
      [
        "plasmic-import:\\s+([",
        ...validJsIdentifierChars,
        "\\.",
        "]+)(?:\\/(component|css|render|globalVariant|projectcss|defaultcss|icon|picture|codeComponent|globalContext|customFunction|splitsProvider|styleTokensProvider|dataTokens|projectModule|rscClient|rscServer))?",
      ].join(""),
    ),
  );
  if (m) {
    return { id: m[1], type: m[2] as PlasmicImportType } as PlasmicImportSpec;
  }
  return undefined;
}

function filterUnformattedMarker(code: string, changed: boolean) {
  const lines = code.split("\n");
  const isUnformattedMarker = (line: string) =>
    line.trim() === "// plasmic-unformatted";
  changed = changed || lines.some(isUnformattedMarker);
  code = lines.filter((line) => !isUnformattedMarker(line)).join("\n");
  return [code, changed] as const;
}

/**
 * Given the argument `code` string, for module at `fromPath`, replaces all Plasmic imports
 * for modules found in `compConfigsMap`.
 */
export async function replaceImports(
  context: PlasmicContext,
  code: string,
  fromPath: string,
  fixImportContext: FixImportContext,
  removeImportDirective: boolean,
  changed = false,
): Promise<string> {
  [code, changed] = filterUnformattedMarker(code, changed);
  const file = parser.parse(code, {
    strictMode: true,
    sourceType: "module",
    plugins: [
      // At a minimum, we need to parse jsx and typescript
      "jsx",
      "typescript",

      // There are also various features that people may have... May just
      // need to add as we encounter them...
      "classProperties",
    ],
  });
  const commentsToRemove = new Set<string>();
  file.program.body.forEach((stmt) => {
    if (stmt.type !== "ImportDeclaration") {
      return;
    }
    const importStmt: ImportDeclaration = stmt;
    const spec = tryParsePlasmicImportSpec(importStmt);
    if (!spec) {
      return;
    }
    changed = true;
    if (removeImportDirective) {
      commentsToRemove.add(stmt.trailingComments?.[0].value || "");
    }
    const type = spec.type;
    const uuid = spec.id;
    if (type === "component") {
      // instantiation of a mapped or managed component
      const compConfig = fixImportContext.components[uuid];
      if (!compConfig) {
        throwMissingReference(context, "component", uuid, fromPath);
      }
      const { modulePath, exportName } = compConfig.importSpec;
      if (exportName) {
        // ensure import { ${exportName} as ${compConfig.name} }
        ensureImportSpecifierWithAlias(stmt, exportName, compConfig.name);
      } else {
        // Keep the same name as it might be different from compConfig.name due
        // to name collisions.
        // ensureImportDefaultSpecifier(stmt, compConfig.name);
      }
      const realPath = makeImportPath(context, fromPath, modulePath);
      stmt.source.value = realPath;
    } else if (type === "render") {
      // import of the PP blackbox
      const compConfig = fixImportContext.components[uuid];
      if (!compConfig) {
        throwMissingReference(context, "component", uuid, fromPath);
      }
      const realPath = makeImportPath(
        context,
        fromPath,
        compConfig.renderModuleFilePath,
      );
      stmt.source.value = realPath;
    } else if (type === "css") {
      // import of the PP css file
      const compConfig = fixImportContext.components[uuid];
      if (!compConfig) {
        throwMissingReference(context, "component", uuid, fromPath);
      }
      const realPath = makeImportPath(
        context,
        fromPath,
        compConfig.cssFilePath,
      );
      stmt.source.value = realPath;
    } else if (type === "globalVariant") {
      // import of global context
      const variantConfig = fixImportContext.globalVariants[uuid];
      if (!variantConfig) {
        throwMissingReference(context, "global variant", uuid, fromPath);
      }
      const realPath = makeImportPath(
        context,
        fromPath,
        variantConfig.contextFilePath,
      );
      stmt.source.value = realPath;
    } else if (type === "icon") {
      // import of global context
      const iconConfig = fixImportContext.icons[uuid];
      if (!iconConfig) {
        throwMissingReference(context, "icon", uuid, fromPath);
      }
      const realPath = makeImportPath(
        context,
        fromPath,
        iconConfig.moduleFilePath,
      );
      stmt.source.value = realPath;
    } else if (type === "picture") {
      const imageConfig = fixImportContext.images[uuid];
      if (!imageConfig) {
        throwMissingReference(context, "image", uuid, fromPath);
      }
      const realPath = makeImportPath(context, fromPath, imageConfig.filePath);
      stmt.source.value = realPath;
    } else if (type === "projectcss") {
      const projectConfig = fixImportContext.projects[uuid];
      if (!projectConfig) {
        throwMissingReference(context, "project", uuid, fromPath);
      }
      const realPath = makeImportPath(
        context,
        fromPath,
        projectConfig.cssFilePath,
      );
      stmt.source.value = realPath;
    } else if (type === "defaultcss") {
      const realPath = makeImportPath(
        context,
        fromPath,
        fixImportContext.config.style.defaultStyleCssFilePath,
      );
      stmt.source.value = realPath;
    } else if (type === "codeComponent") {
      const meta = fixImportContext.codeComponentMetas[uuid];
      if (!meta.componentImportPath) {
        throw new HandledError(
          `Encountered code component "${meta.displayName}" that was not registered with an importPath, so we don't know where to import this component from.  Please see https://docs.plasmic.app/learn/code-components-ref/`,
        );
      }
      if (meta.componentImportPath[0] === ".") {
        // Relative path from the project root
        const toPath = path.join(context.rootDir, meta.componentImportPath);
        assert(path.isAbsolute(toPath), "rootDir must be absolute");
        const realPath = makeImportPath(context, fromPath, toPath, true);
        stmt.source.value = realPath;
      } else {
        // npm package
        stmt.source.value = meta.componentImportPath;
      }
    } else if (type === "codeComponentHelper") {
      const meta = fixImportContext.codeComponentMetas[uuid];
      if (!meta.helper?.importPath) {
        throw new HandledError(
          `Encountered code component "${meta.displayName}" that was not registered with an importPath to the component helper, so we don't know where to import this code component helper from.  Please see https://docs.plasmic.app/learn/code-components-ref/`,
        );
      }
      if (meta.helper.importPath[0] === ".") {
        // Relative path from the project root
        const toPath = path.join(context.rootDir, meta.helper.importPath);
        assert(path.isAbsolute(toPath), "rootDir must be absolute");
        const realPath = makeImportPath(context, fromPath, toPath, true);
        stmt.source.value = realPath;
      } else {
        // npm package
        stmt.source.value = meta.helper.importPath;
      }
    } else if (type === "globalContext") {
      const projectConfig = fixImportContext.projects[uuid];
      if (!projectConfig) {
        throwMissingReference(context, "project", uuid, fromPath);
      }
      const realPath = makeImportPath(
        context,
        fromPath,
        projectConfig.globalContextsFilePath,
      );
      stmt.source.value = realPath;
    } else if (type === "customFunction") {
      const meta = fixImportContext.customFunctionMetas[uuid];
      if (!meta?.importPath) {
        throw new HandledError(
          `Encountered custom function "${uuid}" that was not registered with an importPath, so we don't know where to import this function from. Please see https://docs.plasmic.app/learn/code-components-ref/`,
        );
      }
      if (meta.importPath[0] === ".") {
        // Relative path from the project root
        const toPath = path.join(context.rootDir, meta.importPath);
        assert(path.isAbsolute(toPath), "rootDir must be absolute");
        const realPath = makeImportPath(context, fromPath, toPath, true);
        stmt.source.value = realPath;
      } else {
        // npm package
        stmt.source.value = meta.importPath;
      }
    } else if (type === "splitsProvider") {
      const projectConfig = fixImportContext.projects[uuid];
      if (!projectConfig) {
        throwMissingReference(context, "project", uuid, fromPath);
      }
      const realPath = makeImportPath(
        context,
        fromPath,
        projectConfig.splitsProviderFilePath,
      );
      stmt.source.value = realPath;
    } else if (type === "styleTokensProvider") {
      const projectConfig = fixImportContext.projects[uuid];
      if (!projectConfig) {
        throwMissingReference(context, "project", uuid, fromPath);
      }
      const realPath = makeImportPath(
        context,
        fromPath,
        projectConfig.styleTokensProviderFilePath,
      );
      stmt.source.value = realPath;
    } else if (type === "dataTokens") {
      const projectConfig = fixImportContext.projects[uuid];
      if (!projectConfig) {
        throwMissingReference(context, "project", uuid, fromPath);
      }
      const realPath = makeImportPath(
        context,
        fromPath,
        projectConfig.dataTokensFilePath,
      );
      stmt.source.value = realPath;
    } else if (type === "projectModule") {
      const projectConfig = fixImportContext.projects[uuid];
      if (!projectConfig) {
        throwMissingReference(context, "project", uuid, fromPath);
      }
      const realPath = makeImportPath(
        context,
        fromPath,
        projectConfig.projectModuleFilePath,
      );
      stmt.source.value = realPath;
    } else if (type === "rscClient") {
      const compConfig = fixImportContext.components[uuid];
      if (!compConfig) {
        throwMissingReference(context, "component", uuid, fromPath);
      }
      const clientModulePath = compConfig.rsc?.clientModulePath;
      if (!clientModulePath) {
        throw new HandledError(
          `Encountered Plasmic component "${uuid}" that is missing a rscClientModulePath.`,
        );
      }

      stmt.source.value = makeImportPath(context, fromPath, clientModulePath);
    } else if (type === "rscServer") {
      const compConfig = fixImportContext.components[uuid];
      if (!compConfig) {
        throwMissingReference(context, "component", uuid, fromPath);
      }
      const serverModulePath = compConfig.rsc?.serverModulePath;
      if (!serverModulePath) {
        throw new HandledError(
          `Encountered Plasmic component "${uuid}" that is missing a rscServerModulePath.`,
        );
      }

      logger.info(
        `Fixing "rscServer" with "${serverModulePath}" and from "${fromPath}"`,
      );

      stmt.source.value = makeImportPath(context, fromPath, serverModulePath);
    }
  });

  if (!changed) {
    return code;
  }

  return nodeToFormattedCode(file, !changed, commentsToRemove);
}

function throwMissingReference(
  context: PlasmicContext,
  itemType: string,
  uuid: string,
  fromPath: string,
) {
  let recFix = `Please make sure projects that "${uuid}" depends on have already been synced.`;
  if (context.cliArgs.nonRecursive) {
    recFix = `Please run "plasmic sync" without the --non-recursive flag to sync dependencies.`;
  } else if (!context.cliArgs.force) {
    recFix = `Please run "plasmic sync" with --force flag to force-sync the dependencies.`;
  }
  throw new HandledError(
    `Encountered Plasmic ${itemType} "${uuid}" in ${fromPath} that are being used but have not been synced. ${recFix}`,
  );
}

function makeImportPath(
  context: PlasmicContext,
  fromPath: string,
  toPath: string,
  forceRelative = false,
) {
  let result = toPath;
  const stripExt = context.config.preserveJsImportExtensions
    ? // Do not strip any extensions if the user has explicitly requested to preserve them
      false
    : // Strip extensions only for JavaScript/TypeScript modules
      [".ts", ".tsx", ".js", ".jsx"].includes(
        path.extname(toPath).toLowerCase(),
      );

  if (forceRelative || isLocalModulePath(toPath)) {
    result = path.relative(
      makeFilePath(context, path.dirname(fromPath)),
      makeFilePath(context, toPath),
    );
    if (!result.startsWith(".")) {
      result = `./${result}`;
    }
  }
  if (stripExt) {
    result = stripExtension(result);
  }

  return result;
}

/**
 * Returns true if the argument ComponentConfig.importSpec.modulePath is referencing
 * a local file
 */
export function isLocalModulePath(modulePath: string) {
  // It is a local file reference if the importPath includes the file extension, and
  // modulePath doesn't start with "@" (like an alias by convention, or scoped npm
  // package). This is not a reliable way to detect scoped npm package, but :shrug:
  return !!path.extname(modulePath) && !modulePath.startsWith("@");
}

export interface ComponentModuleRename {
  componentId: string;
  importType: "render" | "css" | "rscServer" | "rscClient";
  oldPath: string;
  newPath: string;
  oldName: string;
  newName: string;
}

function componentExportRenamer(
  r: ComponentModuleRename,
): (name: string) => string | undefined {
  if (r.importType === "css") {
    return () => undefined;
  }
  const names = new Map(
    r.importType === "rscClient"
      ? [[`Client${r.oldName}`, `Client${r.newName}`]]
      : [
          [`Default${r.oldName}Props`, `Default${r.newName}Props`],
          [`Plasmic${r.oldName}`, `Plasmic${r.newName}`],
          [`Plasmic${r.oldName}Server`, `Plasmic${r.newName}Server`],
          [`Plasmic${r.oldName}ServerProps`, `Plasmic${r.newName}ServerProps`],
        ],
  );
  const prefix = `Plasmic${r.oldName}__`;
  return (name: string) =>
    names.get(name) ??
    (r.importType !== "rscClient" && name.startsWith(prefix)
      ? `Plasmic${r.newName}__${name.slice(prefix.length)}`
      : undefined);
}

function importsModule(filePath: string, source: string, modulePath: string) {
  if (source.startsWith(".")) {
    return (
      stripExtension(path.resolve(path.dirname(filePath), source)) ===
      stripExtension(path.resolve(modulePath))
    );
  }
  // The alias root is unknown, so match the path after the alias prefix.
  const target = stripExtension(path.normalize(modulePath));
  const suffix = stripExtension(source.slice(source.indexOf("/") + 1));
  return target === suffix || target.endsWith(`/${suffix}`);
}

/** Update module contracts, leaving local bindings and wrapper exports intact. */
export async function updateRenamedComponentImports(
  code: string,
  oldFilePath: string,
  newFilePath: string,
  renames: ComponentModuleRename[],
): Promise<string> {
  const file = parser.parse(code, {
    sourceType: "module",
    plugins: ["jsx", "typescript", "classProperties"],
  });
  const namespaceRenamers = new Map<
    Node,
    ReturnType<typeof componentExportRenamer>
  >();
  let changed = false;
  const edit = (node: Node, name: string | undefined) => {
    if (!name) {
      return;
    }
    if (babel.types.isIdentifier(node) || babel.types.isJSXIdentifier(node)) {
      changed ||= node.name !== name;
      node.name = name;
    } else if (babel.types.isStringLiteral(node)) {
      changed ||= node.value !== name;
      node.value = name;
    }
  };
  for (const decl of file.program.body) {
    if (
      !(
        decl.type === "ImportDeclaration" ||
        decl.type === "ExportNamedDeclaration" ||
        decl.type === "ExportAllDeclaration"
      ) ||
      !decl.source
    ) {
      continue;
    }
    const source = decl.source.value;
    const marker = tryParsePlasmicImportSpec(decl);
    const matched = renames.find((r) =>
      marker
        ? marker.id === r.componentId && marker.type === r.importType
        : importsModule(oldFilePath, source, r.oldPath),
    );
    if (matched) {
      const rename = componentExportRenamer(matched);
      if (decl.type !== "ExportAllDeclaration") {
        for (const spec of decl.specifiers) {
          if (
            spec.type === "ImportSpecifier" &&
            decl.type === "ImportDeclaration"
          ) {
            const name =
              spec.imported.type === "Identifier"
                ? spec.imported.name
                : spec.imported.value;
            const renamed = rename(name);
            if (renamed) {
              ensureImportSpecifierWithAlias(decl, renamed, spec.local.name);
              changed = true;
            }
          } else if (spec.type === "ExportSpecifier") {
            edit(spec.local, rename(spec.local.name));
          } else if (spec.type === "ImportNamespaceSpecifier") {
            namespaceRenamers.set(spec, rename);
          }
        }
      }
    }
    // Rebase relative imports when a page moves, including user utility imports.
    if (
      source.startsWith(".") &&
      (matched || path.dirname(oldFilePath) !== path.dirname(newFilePath))
    ) {
      const target = matched
        ? stripExtension(matched.newPath) + path.extname(source)
        : path.join(path.dirname(oldFilePath), source);
      const relative = path.relative(path.dirname(newFilePath), target);
      edit(decl.source, relative.startsWith(".") ? relative : `./${relative}`);
    } else if (matched && !source.startsWith(".")) {
      edit(
        decl.source,
        path.join(
          path.dirname(source),
          path.relative(
            path.dirname(matched.oldPath),
            path.dirname(matched.newPath),
          ),
          path.basename(stripExtension(matched.newPath)) + path.extname(source),
        ),
      );
    }
  }
  // RSC generated servers require Client<NewName>. Preserve the local client
  // function and its references; change only the name exported to the server.
  const client = renames.find(
    (r) =>
      r.importType === "rscClient" &&
      path.resolve(r.oldPath) === path.resolve(oldFilePath),
  );
  if (client) {
    const rename = componentExportRenamer(client);
    traverse(file, {
      ExportNamedDeclaration(p) {
        const decl = p.node.declaration;
        if (decl) {
          const names = Object.keys(
            babel.types.getOuterBindingIdentifiers(decl),
          );
          if (names.some((name) => rename(name))) {
            p.replaceWithMultiple([
              decl,
              babel.types.exportNamedDeclaration(
                null,
                names.map((name) =>
                  babel.types.exportSpecifier(
                    babel.types.identifier(name),
                    babel.types.identifier(rename(name) ?? name),
                  ),
                ),
              ),
            ]);
            changed = true;
            p.skip();
          }
        } else {
          for (const spec of p.node.specifiers) {
            if (spec.type === "ExportSpecifier") {
              edit(
                spec.exported,
                rename(
                  spec.exported.type === "Identifier"
                    ? spec.exported.name
                    : spec.exported.value,
                ),
              );
            }
          }
        }
      },
    });
  }
  // Only references to a matched namespace binding need edits inside user code.
  traverse(file, {
    ReferencedIdentifier(p) {
      const binding = p.scope.getBinding(p.node.name);
      const rename = binding && namespaceRenamers.get(binding.path.node);
      if (!rename) {
        return;
      }
      const renameProperty = (node: Node) => {
        const name =
          babel.types.isIdentifier(node) || babel.types.isJSXIdentifier(node)
            ? node.name
            : babel.types.isStringLiteral(node)
              ? node.value
              : undefined;
        const renamed = name && rename(name);
        if (!renamed) {
          return false;
        }
        edit(node, renamed);
        return true;
      };
      const parent = p.parent;
      if (
        (babel.types.isMemberExpression(parent) ||
          babel.types.isOptionalMemberExpression(parent) ||
          babel.types.isJSXMemberExpression(parent)) &&
        parent.object === p.node
      ) {
        if (
          !("computed" in parent && parent.computed) ||
          babel.types.isStringLiteral(parent.property)
        ) {
          renameProperty(parent.property);
        }
      } else if (
        babel.types.isTSQualifiedName(parent) &&
        parent.left === p.node
      ) {
        renameProperty(parent.right);
      } else if (babel.types.isTSTypeQuery(parent)) {
        let query = p.parentPath;
        while (query.parentPath?.isTSParenthesizedType()) {
          query = query.parentPath;
        }
        const indexed = query.parent;
        if (
          babel.types.isTSIndexedAccessType(indexed) &&
          indexed.objectType === query.node &&
          babel.types.isTSLiteralType(indexed.indexType)
        ) {
          renameProperty(indexed.indexType.literal);
        }
      } else if (
        babel.types.isVariableDeclarator(parent) &&
        parent.init === p.node &&
        babel.types.isObjectPattern(parent.id)
      ) {
        for (const prop of parent.id.properties) {
          if (
            babel.types.isObjectProperty(prop) &&
            (!prop.computed || babel.types.isStringLiteral(prop.key))
          ) {
            if (renameProperty(prop.key)) {
              prop.shorthand = false;
            }
          }
        }
      }
    },
  });
  return changed
    ? formatAsLocal(generate(file, { retainLines: true }).code, newFilePath)
    : code;
}

export interface ComponentUpdateSummary {
  // Whether the skeleton module was modified or created.
  skeletonModuleModified: boolean;
}

export interface FixImportContext {
  config: PlasmicConfig;
  components: Record<string, ComponentConfig>;
  codeComponentMetas: Record<string, CodeComponentConfig>;
  customFunctionMetas: Record<string, CustomFunctionConfig>;
  globalVariants: Record<string, GlobalVariantGroupConfig>;
  icons: Record<string, IconConfig>;
  images: Record<string, ImageConfig>;
  projects: Record<string, ProjectConfig>;
}

export const mkFixImportContext = (config: PlasmicConfig): FixImportContext => {
  const allComponents = flatMap(config.projects, (p) => p.components);
  const components = L.keyBy(allComponents, (c) => c.id);
  const allCodeComponents = flatMap(
    config.projects,
    (p) => p.codeComponents || [],
  );
  const allCustomFunctions = flatMap(
    config.projects,
    (p) => p.customFunctions ?? [],
  );
  const codeComponentMetas = L.keyBy(allCodeComponents, (c) => c.id);
  const customFunctionMetas = L.keyBy(allCustomFunctions, (fn) => fn.id);
  const globalVariants = L.keyBy(
    config.globalVariants.variantGroups,
    (c) => c.id,
  );
  const icons = L.keyBy(
    flatMap(config.projects, (p) => p.icons),
    (c) => c.id,
  );
  const images = L.keyBy(
    flatMap(config.projects, (p) => p.images),
    (c) => c.id,
  );
  const projects = L.keyBy(config.projects, (p) => p.projectId);
  return {
    config,
    components,
    codeComponentMetas,
    customFunctionMetas,
    globalVariants,
    icons,
    images,
    projects,
  };
};

/**
 * Assuming that all the files referenced in PlasmicConfig are correct, fixes import statements using PlasmicConfig
 * file locations as the source of truth.
 */
export async function fixAllImportStatements(
  context: PlasmicContext,
  summary?: Map<string, ComponentUpdateSummary>,
) {
  logger.info("Fixing import statements...");
  const config = context.config;
  const fixImportContext = mkFixImportContext(config);
  let lastError: any = undefined;
  for (const project of config.projects) {
    for (const compConfig of project.components) {
      try {
        await fixRscModulesImports(context, fixImportContext, compConfig);
      } catch (err) {
        lastError = err;
      }

      const compSummary = summary?.get(compConfig.id);
      if (summary && !compSummary) {
        continue;
      }
      const fixSkeletonModule = compSummary
        ? compSummary.skeletonModuleModified
        : true;
      if (!summary || compSummary) {
        try {
          await fixComponentImportStatements(
            context,
            compConfig,
            fixImportContext,
            fixSkeletonModule,
          );
        } catch (err) {
          logger.error(
            `Error encountered while fixing imports for ${compConfig.name}: ${err}`,
          );
          lastError = err;
        }
      }
    }
  }

  try {
    await fixGlobalContextImportStatements(context, fixImportContext);
  } catch (err) {
    logger.error(
      `Error encountered while fixing imports for global contexts: ${err}`,
    );
    lastError = err;
  }

  try {
    await fixImportStatements(
      context,
      fixImportContext,
      "splitsProviderFilePath",
      getSplitsProviderResourcePath,
    );
  } catch (err) {
    logger.error(
      `Error encountered while fixing imports for splits provider: ${err}`,
    );
    lastError = err;
  }

  try {
    await fixImportStatements(
      context,
      fixImportContext,
      "projectModuleFilePath",
      getProjectModuleResourcePath,
    );
  } catch (err) {
    logger.error(
      `Error encountered while fixing imports for project module bundle: ${err}`,
    );
    lastError = err;
  }

  try {
    await fixImportStatements(
      context,
      fixImportContext,
      "styleTokensProviderFilePath",
      getStyleTokensProviderResourcePath,
    );
  } catch (err) {
    logger.error(
      `Error encountered while fixing imports for style tokens provider: ${err}`,
    );
    lastError = err;
  }

  try {
    await fixImportStatements(
      context,
      fixImportContext,
      "dataTokensFilePath",
      getDataTokensResourcePath,
    );
  } catch (err) {
    logger.error(
      `Error encountered while fixing imports for data tokens: ${err}`,
    );
    lastError = err;
  }

  try {
    await fixCssImports(context, fixImportContext);
  } catch (err) {
    logger.error(
      `Error encountered while fixing project plasmic.css @imports: ${err}`,
    );
    lastError = err;
  }

  try {
    await fixNextjsGlobalCssFileImports(context);
  } catch (err) {
    logger.error(
      `Error encountered while ensuring plasmic.css imports in Next.js root file: ${err}`,
    );
    lastError = err;
  }

  if (lastError) {
    throw lastError;
  }
}

// @import "../some_dep/plasmic.css"; /* plasmic-import: dep-project-id/projectcss */
const RE_CSS_IMPORT =
  /@import "[^"]*"; \/\* plasmic-import: ([^/\s]+)\/projectcss \*\//g;

async function fixCssImports(
  context: PlasmicContext,
  fixImportContext: FixImportContext,
) {
  for (const project of context.config.projects) {
    if (!project.cssFilePath || !fileExists(context, project.cssFilePath)) {
      continue;
    }

    const absoluteFilePath = makeFilePath(context, project.cssFilePath);
    const prevContent = readFileText(absoluteFilePath);
    const newContent = prevContent.replace(
      RE_CSS_IMPORT,
      (sub, depProjectId) => {
        const depConfig = fixImportContext.projects[depProjectId];
        if (!depConfig?.cssFilePath) {
          return sub;
        }

        let relativePath = path.relative(
          path.dirname(absoluteFilePath),
          makeFilePath(context, depConfig.cssFilePath),
        );
        if (!relativePath.startsWith(".")) {
          relativePath = `./${relativePath}`;
        }
        return `@import "${relativePath}"; /* plasmic-import: ${depProjectId}/projectcss */`;
      },
    );

    if (prevContent !== newContent) {
      await writeFileContent(context, project.cssFilePath, newContent, {
        force: true,
      });
    }
  }
}

/**
 * Ensures the Next.js root entry file (Pages Router `_app.{ext}` or App Router
 * `layout.{ext}`) imports the project-level `plasmic.css` for every top-level
 * project. Next.js disallows global non-module CSS imports outside of these
 * files.
 *
 * Idempotent: if an import with a `plasmic-import: <projectId>/projectcss`
 * marker already exists, only its source path is updated.
 */
async function fixNextjsGlobalCssFileImports(context: PlasmicContext) {
  const config = context.config;
  if (config.platform !== "nextjs") {
    return;
  }

  const pagesDir = config.nextjsConfig?.pagesDir;
  if (pagesDir == null) {
    return;
  }

  const isAppDir = pagesDir.endsWith("app");
  const rootBasename = isAppDir ? "layout" : "_app";

  const absolutePagesDir = path.resolve(context.absoluteSrcDir, pagesDir);
  let absoluteRootPath: string | undefined;
  for (const ext of ["tsx", "jsx", "ts", "js"]) {
    const candidate = path.join(absolutePagesDir, `${rootBasename}.${ext}`);
    if (existsBuffered(candidate)) {
      absoluteRootPath = candidate;
      break;
    }
  }

  // Compute expected root path (even if file doesn't exist) for relative path calculation
  const expectedRootPath =
    absoluteRootPath || path.join(absolutePagesDir, `${rootBasename}.tsx`);

  // One import per top-level project (indirect: false). A repo can have
  // several top-level projects synced side-by-side (rare); each emits its own
  // plasmic.css and needs to be loaded globally. Transitive deps (indirect)
  // are pulled in via @import chains inside their parent's plasmic.css, so
  // we don't import them here.
  const cssImports = config.projects
    .filter(
      (p) =>
        !p.indirect && !!p.cssFilePath && fileExists(context, p.cssFilePath),
    )
    .map((p) => {
      const relativePath = path.relative(
        path.dirname(expectedRootPath),
        makeFilePath(context, p.cssFilePath),
      );
      return {
        projectId: p.projectId,
        importPath: relativePath.startsWith(".")
          ? relativePath
          : `./${relativePath}`,
      };
    });

  if (cssImports.length === 0) {
    return;
  }

  if (!absoluteRootPath) {
    const rootFileName = isAppDir ? "app/layout.tsx" : "pages/_app.tsx";
    const importLines = cssImports
      .map(
        (c) =>
          `import "${c.importPath}"; // plasmic-import: ${c.projectId}/projectcss`,
      )
      .join("\n");
    logger.warn(
      `
Could not find a Next.js root entry file (${rootFileName}). Ensure your project follows Next.js conventions.
You will need to manually add the following imports to your root file:

${importLines}

Once you add the root file, future syncs will keep the import paths up to date.`,
    );
    return;
  }

  const prevContent = readFileText(absoluteRootPath);
  const newContent = await ensureNextjsGlobalCssFileImports(
    prevContent,
    cssImports,
    absoluteRootPath,
  );
  if (newContent !== prevContent) {
    await writeFileContentRaw(absoluteRootPath, newContent, {
      yes: context.cliArgs.yes,
      force: true,
    });
  }
}

function isUnmarkedPlasmicCssImport(stmt: ImportDeclaration): boolean {
  const importPath = stmt.source.value;
  return (
    typeof importPath === "string" &&
    importPath.endsWith("plasmic.css") &&
    stmt.specifiers.length === 0 // side-effect import
  );
}

export async function ensureNextjsGlobalCssFileImports(
  code: string,
  cssImports: {
    projectId: string;
    importPath: string;
  }[],
  filePath: string,
): Promise<string> {
  const file = parser.parse(code, {
    strictMode: false,
    sourceType: "module",
    plugins: ["jsx", "typescript"],
  });

  const targetByProjectId = new Map(cssImports.map((c) => [c.projectId, c]));
  const handledProjectIds = new Set<string>();
  let changed = false;

  // Handle marked imports and remove unmarked plasmic.css imports
  file.program.body = file.program.body.filter((stmt) => {
    if (stmt.type !== "ImportDeclaration") {
      return true;
    }

    const spec = tryParsePlasmicImportSpec(stmt);
    if (spec && spec.type === "projectcss") {
      const target = targetByProjectId.get(spec.id);
      if (!target) {
        return true;
      }
      handledProjectIds.add(spec.id);
      if (stmt.source.value !== target.importPath) {
        stmt.source.value = target.importPath;
        changed = true;
      }
      return true;
    }

    // Remove unmarked plasmic.css imports (will be re-added with marker below)
    if (!spec && isUnmarkedPlasmicCssImport(stmt)) {
      changed = true;
      return false;
    }

    return true;
  });

  const toInsert = cssImports.filter(
    (c) => !handledProjectIds.has(c.projectId),
  );
  if (toInsert.length > 0) {
    changed = true;
    for (const { projectId, importPath } of [...toInsert].reverse()) {
      const decl = babel.types.importDeclaration(
        [],
        babel.types.stringLiteral(importPath),
      );
      babel.types.addComment(
        decl,
        "trailing",
        ` plasmic-import: ${projectId}/projectcss`,
        true,
      );
      file.program.body.unshift(decl);
    }
  }

  if (!changed) {
    return code;
  }

  const generated = generate(file, {
    retainLines: false,
    shouldPrintComment: () => true,
  }).code;
  return await formatAsLocal(generated, filePath, { arrowParens: "avoid" });
}

async function fixComponentImportStatements(
  context: PlasmicContext,
  compConfig: ComponentConfig,
  fixImportContext: FixImportContext,
  fixSkeletonModule: boolean,
) {
  // If ComponentConfig.importPath is still a local file, we best-effort also fix up the import statements there.
  if (
    compConfig.type !== "mapped" &&
    isLocalModulePath(compConfig.importSpec.modulePath) &&
    fixSkeletonModule
  ) {
    await fixFileImportStatements(
      context,
      compConfig.importSpec.modulePath,
      fixImportContext,
      true,
    );
  }

  let renderModuleChanged = false;

  if (["files", "public-files"].includes(context.config.images.scheme)) {
    await fixComponentCssReferences(
      context,
      fixImportContext,
      compConfig.cssFilePath,
    );
    if (context.config.images.scheme === "public-files") {
      renderModuleChanged = await fixComponentImagesReferences(
        context,
        fixImportContext,
        compConfig.renderModuleFilePath,
      );
    }
  }

  // Fix file imports and run prettier just after fixing image references
  await fixFileImportStatements(
    context,
    compConfig.renderModuleFilePath,
    fixImportContext,
    false,
    renderModuleChanged,
  );
}

async function fixFileImportStatements(
  context: PlasmicContext,
  srcDirFilePath: string,
  fixImportContext: FixImportContext,
  removeImportDirective: boolean,
  fileHasChanged = false,
) {
  const filePath = makeFilePath(context, srcDirFilePath);
  if (!existsBuffered(filePath)) {
    logger.warn(
      `Cannot fix imports in non-existing file ${srcDirFilePath}. Check your plasmic.json file for invalid entries.`,
    );
    return;
  }

  const prevContent = readFileText(filePath).toString();

  const newContent = await replaceImports(
    context,
    prevContent,
    srcDirFilePath,
    fixImportContext,
    removeImportDirective,
    fileHasChanged,
  );
  if (prevContent !== newContent) {
    await writeFileContent(context, srcDirFilePath, newContent, {
      force: true,
    });
  }
}

interface TsSyncApi {
  transpileModule(
    input: string,
    options: { compilerOptions: Record<string, unknown> },
  ): { outputText: string };
}

class TsTranspiler {
  private static api: TsSyncApi | undefined = undefined;
  private static opts: Record<string, unknown> | undefined = undefined;

  private static load() {
    if (!this.api || !this.opts) {
      let ts: any;
      try {
        ts = createRequire(__filename)("typescript/sync");
      } catch (e) {
        throw new HandledError(
          `Failed to load the TypeScript compiler, which generates JavaScript code. It requires Node.js 20.19+ or 22.12+, and you are running ${process.version}. ${e}`,
        );
      }
      this.api = new ts.API() as TsSyncApi;
      this.opts = {
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.ES2015,
        jsx: ts.JsxEmit.Preserve,
        removeComments: false,
      };
    }
    return { api: this.api, opts: this.opts };
  }

  static transpile(code: string): string {
    const { api, opts } = this.load();
    return api.transpileModule(code, { compilerOptions: opts }).outputText;
  }
}

const USE_STRICT_PROLOGUE = `"use strict";\n`;

function removeUseStrictAddedByTranspile(input: string, output: string) {
  const inputHasUseStrict = /^\s*(["'])use strict\1/.test(input);
  if (!inputHasUseStrict && output.startsWith(USE_STRICT_PROLOGUE)) {
    return output.slice(USE_STRICT_PROLOGUE.length);
  }
  return output;
}

export const tsxToJsx = (code: string) => {
  // when the code has jsx pragma, typescript will remove comments, and remove
  // "import React from 'React'" if React is unused. So we first invalidate it.
  // We also need to add the usageMagic to prevent typescript from remove the
  // import of ncreatePlasmicElementProxy.
  const usageMagic = "\ncreatePlasmicElementProxy();";
  const jsxPragmas = ["jsx", "jsxFrag", "jsxRuntime", "jsxImportSource"];

  function prepForTranspile(str: string) {
    for (const p of jsxPragmas) {
      str = str.replace(`/** @${p} `, `/** @ ${p} `);
    }
    return str + usageMagic;
  }

  function fixPostTranspile(str: string) {
    for (const p of jsxPragmas) {
      str = str.replace(`/** @ ${p} `, `/** @${p} `);
    }
    str = str.replace(usageMagic, "");
    return str;
  }

  const input = prepForTranspile(code);
  const output = removeUseStrictAddedByTranspile(
    input,
    TsTranspiler.transpile(input),
  );
  return fixPostTranspile(output);
};

export async function maybeConvertTsxToJsx(
  fileName: string,
  content: string,
): Promise<[string, string]> {
  if (fileName.endsWith("tsx")) {
    const jsFileName = stripExtension(fileName) + ".jsx";
    const jsContent = await formatScript(tsxToJsx(content));
    return [jsFileName, jsContent];
  }
  return [fileName, content];
}

export async function formatScript(code: string): Promise<string> {
  const file = parser.parse(code, {
    strictMode: true,
    sourceType: "module",
    plugins: ["jsx", "typescript"],
  });
  let newLineMarker = "THIS_SHALL_BE_NEW_LINE";
  while (code.includes(newLineMarker)) {
    newLineMarker = newLineMarker + "_REALLY";
  }
  traverse(file, {
    Statement: function (filePath) {
      if (
        file.program.body.includes(filePath.node) &&
        filePath.node.type !== "ImportDeclaration"
      ) {
        filePath.insertBefore(babel.types.stringLiteral(newLineMarker));
        filePath.skip();
      }
    },
  });

  const withmarkers = await nodeToFormattedCode(file, true);
  const withNewLines = withmarkers.replace(
    new RegExp(`"${newLineMarker}"`, "g"),
    "\n",
  );
  return await formatAsLocal(withNewLines, "/tmp/x.tsx", {
    printWidth: 80,
    tabWidth: 2,
    useTabs: false,
  });
}

async function fixGlobalContextImportStatements(
  context: PlasmicContext,
  fixImportContext: FixImportContext,
) {
  for (const project of context.config.projects) {
    if (!project.globalContextsFilePath) {
      continue;
    }
    const resourcePath = getGlobalContextsResourcePath(context, project);

    let prevContent: string;
    try {
      prevContent = readFileText(
        makeFilePath(context, resourcePath),
      ).toString();
    } catch (e) {
      logger.warn(
        `${resourcePath} is missing. If you deleted this component, remember to remove the component from ${CONFIG_FILE_NAME}`,
      );
      throw e;
    }

    const newContent = await replaceImports(
      context,
      prevContent,
      resourcePath,
      fixImportContext,
      false,
      true,
    );

    if (prevContent !== newContent) {
      await writeFileContent(context, resourcePath, newContent, {
        force: true,
      });
    }
  }
}

async function fixImportStatements(
  context: PlasmicContext,
  fixImportContext: FixImportContext,
  configKey: keyof ProjectConfig,
  getResourcePath: (ctx: PlasmicContext, project: ProjectConfig) => string,
) {
  for (const project of context.config.projects) {
    if (!project[configKey]) {
      continue;
    }

    const resourcePath = getResourcePath(context, project);

    let prevContent: string;
    try {
      prevContent = readFileText(
        makeFilePath(context, resourcePath),
      ).toString();
    } catch (e) {
      logger.warn(
        `${resourcePath} is missing. If you deleted this component, remember to remove the component from ${CONFIG_FILE_NAME}`,
      );
      throw e;
    }

    const newContent = await replaceImports(
      context,
      prevContent,
      resourcePath,
      fixImportContext,
      false,
      true,
    );

    if (prevContent !== newContent) {
      await writeFileContent(context, resourcePath, newContent, {
        force: true,
      });
    }
  }
}

export async function fixRscModulesImports(
  context: PlasmicContext,
  fixImportContext: FixImportContext,
  compConfig: ComponentConfig,
) {
  const errors: any[] = [];

  for (const modulePath of [
    compConfig.rsc?.clientModulePath,
    compConfig.rsc?.serverModulePath,
  ]) {
    if (!modulePath) {
      continue;
    }

    try {
      await fixFileImportStatements(
        context,
        modulePath,
        fixImportContext,
        false,
      );
    } catch (err) {
      logger.error(
        `Error encountered while fixing imports for rsc modules ${compConfig.name}: ${err}`,
      );

      errors.push(err);
    }
  }

  if (errors.length) {
    throw errors[0];
  }
}
