import { DevFlagsType } from "@/wab/shared/devflags";

function emailDomain(email: string | undefined | null) {
  const at = email?.lastIndexOf("@") ?? -1;
  return email && at > 0
    ? email
        .slice(at + 1)
        .trim()
        .toLowerCase()
    : undefined;
}

export function isAdminTeamEmail(
  email: string | undefined | null,
  devflags: DevFlagsType,
): boolean {
  return emailDomain(email) === devflags.adminTeamDomain.trim().toLowerCase();
}

export function isGoogleAuthRequiredEmailDomain(
  email: string,
  devflags: DevFlagsType,
): boolean {
  const domain = emailDomain(email);
  return devflags.googleAuthRequiredEmailDomains.some(
    (dom) => domain === dom.trim().toLowerCase(),
  );
}
