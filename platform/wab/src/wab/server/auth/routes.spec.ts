/** @vitest-environment node */

import { SharedApiTester } from "@/wab/server/__testonly__/api-tester";
import {
  createBackend,
  createDatabase,
} from "@/wab/server/__testonly__/backend-util";
import { upsertOauthUser } from "@/wab/server/auth/passport-cfg";
import { DbMgr, SUPER_USER } from "@/wab/server/db/DbMgr";
import {
  BadRequestError,
  PreconditionFailedError,
  UnauthorizedError,
} from "@/wab/shared/ApiErrors/errors";
import { MAX_GRANTS_PER_REQUEST, TeamId } from "@/wab/shared/ApiSchema";
import { DEVFLAGS } from "@/wab/shared/devflags";
import { MAX_PASSWORD_LENGTH } from "@/wab/shared/password-policy";
import { Request } from "express-serve-static-core";

describe("auth", () => {
  let api: SharedApiTester;
  let sudoDbMgr: DbMgr;
  let baseURL: string;
  let cleanup: () => Promise<void>;

  beforeAll(async () => {
    const { dburi, con, cleanup: cleanupDatabase } = await createDatabase();
    sudoDbMgr = new DbMgr(con.createEntityManager(), SUPER_USER);

    const { host, cleanup: cleanupBackend } = await createBackend(dburi);
    baseURL = `${host}/api/v1`;

    cleanup = async () => {
      await cleanupBackend();
      await cleanupDatabase();
    };
  });

  beforeEach(async () => {
    api = new SharedApiTester(baseURL);
    await api.refreshCsrfToken();
  });

  afterEach(async () => {
    await api.dispose();
  });

  afterAll(async () => {
    await cleanup();
  });

  it("can signup, logout, login", async () => {
    const email = `${Date.now()}@example.com`;
    expect(
      await api.signUp({
        email: ` ${email.toUpperCase()} `,
        password: "SuperStrongPassword!!",
        firstName: "GivenName",
        lastName: "FamilyName",
      }),
    ).toMatchObject({
      status: true,
      user: {
        email,
        firstName: "GivenName",
        lastName: "FamilyName",
      },
    });
    expect(await api.getSelfInfo()).toMatchObject({
      user: { email },
    });
    await api.logout();
    await expect(api.getSelfInfo()).rejects.toThrow(UnauthorizedError);
    await api.login({
      email,
      password: "SuperStrongPassword!!",
    });
    expect(await api.getSelfInfo()).toMatchObject({
      user: { email },
    });
  });

  describe("signup", () => {
    it.each([
      "user@PLASMIC.APP",
      "user@Plasmic.App",
      "user@plasmic.app ",
      " user@plasmic.app",
      "user@other.com@plasmic.app",
    ])("rejects password signup for %j", async (email) => {
      expect(
        await api.signUp({
          email,
          password: "SuperStrongPassword!!",
          firstName: "GivenName",
          lastName: "FamilyName",
        }),
      ).toEqual({ status: false, reason: "BadEmailError" });
    });

    it("rejects weak passwords", async () => {
      const email = `${Date.now()}@example.com`;
      expect(
        await api.signUp({
          email,
          password: "1234",
          firstName: "GivenName",
          lastName: "FamilyName",
        }),
      ).toEqual({
        status: false,
        reason: "WeakPasswordError",
      });
    });

    it("rejects passwords that are too long", async () => {
      const signUpParams = {
        email: `${Date.now()}@example.com`,
        password: "SuperStrongPassword!!" + "a".repeat(MAX_PASSWORD_LENGTH),
        firstName: "GivenName",
        lastName: "FamilyName",
      };
      expect(await api.signUp(signUpParams)).toEqual({
        status: false,
        reason: "PasswordTooLongError",
      });

      signUpParams.password = signUpParams.password.slice(
        0,
        MAX_PASSWORD_LENGTH,
      );
      expect(await api.signUp(signUpParams)).toMatchObject({
        status: true,
      });
    });

    it("rejects if email already used", async () => {
      const email = `${Date.now()}@example.com`;
      const data = {
        email,
        password: "SuperStrongPassword!!",
        firstName: "GivenName",
        lastName: "FamilyName",
      };
      expect(await api.signUp(data)).toMatchObject({
        status: true,
      });
      expect(await api.signUp(data)).toMatchObject({
        status: false,
        reason: "EmailSent",
      });
    });
  });

  it("requires verified Google identity before linking an existing admin address", async () => {
    const email = "link@plasmic.app";
    const user = await sudoDbMgr.createUser({
      email,
      password: "SuperStrongPassword!!",
      needsTeamCreationPrompt: true,
    });
    const req = {
      devflags: DEVFLAGS,
      noTxMgr: sudoDbMgr.getEntMgr(),
    } as Request;
    const link = (provider: "google" | "okta", verified: boolean) => {
      const profile = {
        provider,
        id: "identity",
        displayName: "Staff",
        emails: [{ value: " Link@Plasmic.App " }],
        _json: { email, email_verified: verified, hd: "plasmic.app" },
      };
      return upsertOauthUser(req, provider, "access", "refresh", profile, {});
    };
    await expect(link("okta", true)).rejects.toThrow(/verified Google/);
    await expect(link("google", false)).rejects.toThrow(/verified Google/);
    const linked = await link("google", true);
    expect(linked.id).toBe(user.id);
  });

  describe("login", () => {
    it("blocks existing passwords and reset tokens for Google-only accounts", async () => {
      const email = "staff@plasmic.app";
      const password = "SuperStrongPassword!!";
      const user = await sudoDbMgr.createUser({
        email,
        password,
        needsTeamCreationPrompt: true,
      });
      await sudoDbMgr.markEmailAsVerified(user);
      const resetPasswordToken =
        await sudoDbMgr.createResetPasswordForUser(user);
      expect(await api.login({ email, password })).toEqual({
        status: false,
        reason: "IncorrectLoginError",
      });
      expect(
        await api.resetPassword({
          email,
          resetPasswordToken,
          newPassword: password,
        }),
      ).toEqual({
        status: false,
        reason: "InvalidToken",
      });
    });

    it("is rate limited", async () => {
      await api.dispose();
      api = new SharedApiTester(baseURL, {
        "x-plasmic-test-rate-limit": "true",
      });
      await api.refreshCsrfToken();
      for (let i = 0; i < 20; ++i) {
        try {
          const res = await api.login({
            email: `${Date.now()}@example.com`,
            password: "SuperStrongPassword!!",
          });
          expect(res).toEqual({
            status: false,
            reason: "IncorrectLoginError",
          });
          expect(i).toBeLessThan(15);
        } catch (error: unknown) {
          if (error instanceof Error && error.message.includes("429")) {
            expect(i).toBeGreaterThanOrEqual(15);
          } else {
            throw error;
          }
        }
      }
    });
  });

  describe("grantRevoke", () => {
    it("is rate limited per user", async () => {
      await api.dispose();
      api = new SharedApiTester(baseURL);
      await api.refreshCsrfToken();
      await api.signUp({
        email: `${Date.now()}@example.com`,
        password: "SuperStrongPassword!!",
        firstName: "GivenName",
        lastName: "FamilyName",
      });
      const dbUser = await sudoDbMgr.getUserById(api.user()!.id);
      await sudoDbMgr.markEmailAsVerified(dbUser);

      api.setBaseHeader("x-plasmic-test-rate-limit", "true");

      for (let i = 0; i < 35; ++i) {
        try {
          await api.grantRevoke({ grants: [], revokes: [] });
          expect(i).toBeLessThan(30);
        } catch (error: unknown) {
          if (error instanceof Error && error.message.includes("429")) {
            expect(i).toBeGreaterThanOrEqual(30);
          } else {
            throw error;
          }
        }
      }
    });

    it("rejects more than the max grants per request", async () => {
      await api.signUp({
        email: `${Date.now()}@example.com`,
        password: "SuperStrongPassword!!",
        firstName: "GivenName",
        lastName: "FamilyName",
      });
      const dbUser = await sudoDbMgr.getUserById(api.user()!.id);
      await sudoDbMgr.markEmailAsVerified(dbUser);

      // The cap is enforced before any resource resolution, so the teamId
      // doesn't need to reference a real team.
      const grants = Array.from(
        { length: MAX_GRANTS_PER_REQUEST + 1 },
        (_, i) => ({
          email: `recipient-${i}@example.com`,
          teamId: "fake-team" as TeamId,
          accessLevel: "editor" as const,
        }),
      );

      await expect(api.grantRevoke({ grants, revokes: [] })).rejects.toThrow(
        BadRequestError,
      );
    });
  });

  describe("deleteSelf", () => {
    it("works", async () => {
      const email = `${Date.now()}@example.com`;
      await api.signUp({
        email,
        password: "SuperStrongPassword!!",
        firstName: "GivenName",
        lastName: "FamilyName",
      });

      // Mark email as verified before the user is allowed to do anything.
      expect(api.user()).toBeDefined();
      const dbUser = await sudoDbMgr.getUserById(api.user()!.id);
      await sudoDbMgr.markEmailAsVerified(dbUser);

      // Create a non-personal team.
      const teamResponse = await api.createTeam("Example team");
      const team = teamResponse.team;

      // User should have 2 teams now, one personal, one non-personal.
      await expect(api.listTeams()).resolves.toMatchObject({
        teams: expect.arrayContaining([
          expect.objectContaining({
            name: "Personal team",
          }),
          expect.objectContaining({
            name: "Example team",
          }),
        ]),
      });

      // User should not be able to delete themselves,
      // since there would be a team left without an owner.
      await expect(api.deleteSelf()).rejects.toThrow(PreconditionFailedError);
      expect(api.user()).toBeDefined();
      await expect(api.getSelfInfo()).resolves.toMatchObject({
        user: { email },
      });

      // Delete the non-personal team.
      await api.deleteTeam(team.id);

      // User should be able to delete themselves now.
      await api.deleteSelf();
      expect(api.user()).toBeUndefined();
      await expect(api.getSelfInfo()).rejects.toThrow(UnauthorizedError);

      // User should not be able to login again.
      await expect(
        api.login({
          email,
          password: "SuperStrongPassword!!",
        }),
      ).resolves.toMatchObject({
        status: false,
        reason: "IncorrectLoginError",
      });
    });
  });
});
