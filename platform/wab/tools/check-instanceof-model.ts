import { instUtil } from "../src/wab/shared/model/InstUtil";
import * as fs from "fs";
import { without } from "lodash";

function main() {
  const content = fs.readFileSync("oxlint.config.mts", "utf8");
  // Omit Type because there are legitimate uses of it.
  const classNames = without(
    Object.keys(instUtil.meta.clsByName),
    "Type",
  ).sort();
  const patternString = classNames.join("|");
  if (!content.includes("const TYPES = `" + patternString + "`")) {
    console.error(
      "Update TYPES in oxlint.config.mts to match the model schema:\n\n" +
        patternString,
    );
    process.exit(1);
  }
}

main();
