import {
  isAdminTeamEmail,
  isGoogleAuthRequiredEmailDomain,
} from "@/wab/shared/devflag-utils";
import { DEVFLAGS } from "@/wab/shared/devflags";

const flags = {
  ...DEVFLAGS,
  adminTeamDomain: " Plasmic.App ",
  googleAuthRequiredEmailDomains: [" Plasmic.App "],
};

it.each([
  [" User@PLASMIC.APP ", true],
  ["user@sub.plasmic.app", false],
  ["user@plasmic.app.example", false],
  ["user@plаsmic.app", false], // Cyrillic а
  ["user@plasmic.app@other.example", false],
] as const)("matches only the exact domain in %s", (email, expected) => {
  expect(isAdminTeamEmail(email, flags)).toBe(expected);
  expect(isGoogleAuthRequiredEmailDomain(email, flags)).toBe(expected);
});
