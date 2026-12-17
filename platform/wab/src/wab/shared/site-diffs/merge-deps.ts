import { lt, sortAsc } from "@/wab/commons/semver";
import { Bundler } from "@/wab/shared/bundler";
import { ensure, isNonNil, removeWhere } from "@/wab/shared/common";
import {
  OldToNewDepMap,
  getOldToNewDepMap,
  upgradeProjectDeps,
} from "@/wab/shared/core/project-deps";
import { getAllAttachedTpls } from "@/wab/shared/core/sites";
import { flattenExprs, isTplComponent } from "@/wab/shared/core/tpls";
import {
  ProjectDependency,
  Site,
  isKnownVariantsRef,
} from "@/wab/shared/model/classes";

export interface DepMapEntry {
  oldDep: ProjectDependency;
  newDep: ProjectDependency;
  map: OldToNewDepMap;
}

/**
 * Rebinds matching component, param and variant references on all four sites
 * to the newest version of each dependency present on either branch.
 *
 * restoreInputSites() restores the original references on the ancestor and
 * both branches. The merged site keeps its new references.
 *
 * Returns one map per distinct old/new dependency pair so mergeMappedSites()
 * can identify discarded param edits after the merge fixes run.
 */
export function mapSitesToNewestDep(
  ancestor: Site,
  left: Site,
  right: Site,
  merged: Site,
): { restoreInputSites: () => void; maps: DepMapEntry[] } {
  const pkgIds = new Set(
    [ancestor, left, right].flatMap((site) =>
      site.projectDependencies.map((dep) => dep.pkgId),
    ),
  );

  const restores: (() => void)[] = [];
  const maps: DepMapEntry[] = [];

  for (const pkgId of pkgIds) {
    const branchDeps = [left, right]
      .map((site) =>
        site.projectDependencies.find((dep) => dep.pkgId === pkgId),
      )
      .filter(isNonNil);
    if (branchDeps.length === 0) {
      continue;
    }

    const newestDep = branchDeps.reduce((newest, dep) =>
      lt(newest.version, dep.version) ? dep : newest,
    );
    for (const site of [ancestor, left, right, merged]) {
      const oldDep = site.projectDependencies.find((d) => d.pkgId === pkgId);
      if (!oldDep || oldDep === newestDep) {
        continue;
      }

      let depMap = maps.find((m) => m.oldDep === oldDep);
      if (!depMap) {
        depMap = {
          oldDep,
          newDep: newestDep,
          map: getOldToNewDepMap(oldDep, newestDep),
        };
        maps.push(depMap);
      }

      const restore = mapInstancesToDep(site, depMap.map);
      if (site !== merged) {
        restores.push(restore);
      }
    }
  }

  return {
    restoreInputSites: () =>
      [...restores].reverse().forEach((restore) => restore()),
    maps,
  };
}

function mapInstancesToDep(site: Site, oldToNew: OldToNewDepMap) {
  const restores: (() => void)[] = [];
  for (const tpl of getAllAttachedTpls(site)) {
    if (!isTplComponent(tpl)) {
      continue;
    }
    const newComp = oldToNew.components.get(tpl.component);
    if (!newComp) {
      continue;
    }

    const oldComp = tpl.component;
    restores.push(() => (tpl.component = oldComp));
    tpl.component = newComp;

    for (const vs of tpl.vsettings) {
      for (const arg of vs.args) {
        const oldParam = arg.param;
        const newParam = oldToNew.params.get(oldParam);
        if (newParam) {
          restores.push(() => (arg.param = oldParam));
          arg.param = newParam;
        }

        for (const expr of flattenExprs(arg.expr).filter(isKnownVariantsRef)) {
          const oldVariants = expr.variants;
          restores.push(() => (expr.variants = oldVariants));
          expr.variants = oldVariants.map((v) => oldToNew.variants.get(v) ?? v);
        }
      }
    }
  }

  return () => [...restores].reverse().forEach((restore) => restore());
}

export function fixProjectDependencies(
  ancestor: Site,
  left: Site,
  right: Site,
  merged: Site,
  bundler: Bundler,
) {
  const [ancestorDeps, leftDeps, rightDeps] = [ancestor, left, right].map(
    (site) => new Map(site.projectDependencies.map((dep) => [dep.pkgId, dep])),
  );
  const allDeps = [
    ...new Set(
      [ancestorDeps, leftDeps, rightDeps].flatMap((deps) => [...deps.keys()]),
    ),
  ];

  // Each entry contains a list of updates to run sequentially
  const updates: [ProjectDependency, ProjectDependency | undefined][][] = [];
  const newDeps: ProjectDependency[] = [];

  allDeps.forEach((pkgId) => {
    const ancestorDep = ancestorDeps.get(pkgId);
    if (ancestorDep) {
      // The dependency pre-existed, check for changes
      if (!leftDeps.has(pkgId) || !rightDeps.has(pkgId)) {
        // Dep has been deleted! We need to delete it in the merged site
        const maybeOtherVersion = leftDeps.get(pkgId) || rightDeps.get(pkgId);
        if (maybeOtherVersion) {
          // Update before deleting!
          updates.push([
            [ancestorDep, maybeOtherVersion],
            [maybeOtherVersion, undefined],
          ]);
        } else {
          // No update, simply delete it
          updates.push([[ancestorDep, undefined]]);
        }
      } else {
        // Not deleted, but might have upgraded (maybe more than once!)
        const leftDep = ensure(
          leftDeps.get(pkgId),
          `Already checked for deletion`,
        );
        const rightDep = ensure(
          rightDeps.get(pkgId),
          `Already checked for deletion`,
        );
        // Get the ordered list of versions and upgrade sequentially
        const versionList = sortAsc([
          ...new Set([
            ancestorDep.version,
            leftDep.version,
            rightDep.version,
          ]).keys(),
        ]);
        const updatesList = versionList
          .slice(1)
          .map((nextVersion, index): [ProjectDependency, ProjectDependency] => {
            const previousVersion = versionList[index];
            const previousDep = ensure(
              [ancestorDep, leftDep, rightDep].find(
                (dep) => dep.version === previousVersion,
              ),
              `Unexpected previous version ${previousVersion}`,
            );
            const nextDep = ensure(
              [ancestorDep, leftDep, rightDep].find(
                (dep) => dep.version === nextVersion,
              ),
              `Unexpected previous version ${previousVersion}`,
            );
            return [previousDep, nextDep];
          });
        if (updatesList.length !== 0) {
          updates.push(updatesList);
        }
      }
    } else {
      // New dep! Check for conflicting versions
      const maybeLeft = leftDeps.get(pkgId);
      const maybeRight = rightDeps.get(pkgId);
      if (maybeLeft && maybeRight && maybeLeft.version !== maybeRight.version) {
        updates.push([
          lt(maybeLeft.version, maybeRight.version)
            ? [maybeLeft, maybeRight]
            : [maybeRight, maybeLeft],
        ]);
      } else {
        const newDep = maybeLeft || maybeRight;
        if (newDep) {
          newDeps.push(newDep);
        }
      }
    }
  });
  merged.projectDependencies = [...merged.projectDependencies, ...newDeps];

  while (updates.length > 0) {
    // Get the next list of updates
    const nextUpdateRound = updates.map(([[oldDep, newDep]]) => ({
      oldDep,
      newDep,
    }));
    updates.forEach((list) => list.splice(0, 1));
    removeWhere(updates, (list) => list.length === 0);

    // Fix merged.projectDependencies so it contains only the `oldVersion`
    const keptDeps = merged.projectDependencies.filter(
      (dep) =>
        !nextUpdateRound.find(
          ({ oldDep }) =>
            oldDep.pkgId === dep.pkgId && oldDep.version !== dep.version,
        ),
    );
    const isKept = (oldDep: ProjectDependency) =>
      keptDeps.some(
        (dep) => oldDep.pkgId === dep.pkgId && oldDep.version === dep.version,
      );
    for (const { oldDep } of nextUpdateRound) {
      if (!isKept(oldDep)) {
        keptDeps.push(oldDep);
      }
    }
    merged.projectDependencies = keptDeps;

    // Upgrade `oldVersion` to `newVersion`
    upgradeProjectDeps(merged, nextUpdateRound);
  }

  // `upgradeProjectDeps` might create several new instances; bundle the site to
  // make sure they all have `iid`s
  bundler.bundle(merged, bundler.addrOfUnsafe(merged).uuid, "");
}

export const _testonly = { mapInstancesToDep };
