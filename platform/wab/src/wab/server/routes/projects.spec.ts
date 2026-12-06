/** @vitest-environment node */

import { ApiTester } from "@/wab/server/__testonly__/api-tester";
import {
  createBackend,
  createDatabase,
} from "@/wab/server/__testonly__/backend-util";
import { ensureDbConnection } from "@/wab/server/db/DbCon";
import { seedTestUserAndProjects } from "@/wab/server/db/DbInit";
import {
  DEFAULT_DEV_PASSWORD,
  DbMgr,
  SUPER_USER,
  normalActor,
} from "@/wab/server/db/DbMgr";
import { Project, User } from "@/wab/server/entities/Entities";
import { ensure } from "@/wab/shared/common";
import { io } from "socket.io-client";

describe("project routes", () => {
  let api: ApiTester;
  let baseURL: string;
  let cleanup: () => Promise<void>;

  let user: User;
  let contentUser: User;
  let project: Project;
  /** Read-only token, handed out to published apps and loader clients. */
  let publicToken: string;
  /** Write-capable token, must never leave the server. */
  let secretToken: string;

  beforeAll(async () => {
    const {
      dburi,
      dbname,
      cleanup: cleanupDatabase,
    } = await createDatabase("project_routes");
    const con = await ensureDbConnection(dburi, dbname);
    await con.synchronize();
    await con.transaction(async (em) => {
      const userAndProjects = await seedTestUserAndProjects(
        em,
        { email: "user@example.com" },
        1,
      );
      user = userAndProjects.user;

      const db = new DbMgr(em, normalActor(user.id));
      // Give the project a secret API token, as the "Regenerate secret token"
      // flow in Studio does.
      project = await db.updateProject(
        { id: userAndProjects.projects[0].id },
        true,
      );
      publicToken = ensure(project.projectApiToken, "expected public token");
      secretToken = ensure(project.secretApiToken, "expected secret token");
      expect(secretToken).not.toEqual(publicToken);

      const sudo = new DbMgr(em, SUPER_USER);
      contentUser = await sudo.createUser({
        email: "content@example.com",
        password: DEFAULT_DEV_PASSWORD,
        firstName: "Content",
        lastName: "Creator",
        needsIntroSplash: false,
        needsSurvey: false,
        needsTeamCreationPrompt: false,
      });
      await sudo.markEmailAsVerified(contentUser);
      await db.grantProjectPermissionByEmail(
        project.id,
        contentUser.email,
        "content",
      );
    });

    const { host, cleanup: cleanupBackend } = await createBackend(dburi);
    baseURL = host;

    cleanup = async () => {
      await cleanupBackend();
      await cleanupDatabase();
    };
  });

  beforeEach(() => {
    // No session cookie and no user API token: the project API token in the
    // header is the caller's only credential, exactly as for a published app.
    api = new ApiTester(baseURL);
  });

  afterEach(async () => {
    await api.dispose();
  });

  afterAll(async () => {
    await cleanup();
  });

  function withPublicToken() {
    return {
      headers: {
        "x-plasmic-api-project-tokens": `${project.id}:${publicToken}`,
      },
    };
  }

  /** Authenticates as `u`; only accepted outside production. */
  function asUser(u: User) {
    return {
      headers: {
        "x-plasmic-api-user": u.email,
        "x-plasmic-api-password": DEFAULT_DEV_PASSWORD,
      },
    };
  }

  describe.each(["missing", "invalid"])(
    "%s project credentials",
    (credentials) => {
      function headers(): Record<string, string> {
        return credentials === "invalid"
          ? { "x-plasmic-api-project-tokens": `${project.id}:incorrect` }
          : {};
      }

      it("emits an access error before disconnecting socket subscribers", async () => {
        const socket = io(baseURL, {
          path: "/api/v1/socket",
          extraHeaders: headers(),
          autoConnect: false,
          reconnection: false,
        });
        const errors: string[] = [];
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
          const disconnected = new Promise<string>((resolve, reject) => {
            timeout = setTimeout(
              () => reject(new Error("Socket did not disconnect")),
              10000,
            );
            socket.on("connect_error", reject);
            socket.on("error", (error) => errors.push(error));
            socket.on("disconnect", resolve);
            socket.on("initServerInfo", () => {
              socket.emit("subscribe", {
                namespace: "projects",
                projectIds: [project.id],
              });
            });
          });
          socket.connect();
          expect(await disconnected).toEqual("io server disconnect");
          expect(errors).toEqual([`No read access to projects ${project.id}`]);
        } finally {
          clearTimeout(timeout);
          socket.disconnect();
        }
      });

      it.each(["preview", "versioned"])(
        "returns an actionable loader %s error",
        async (route) => {
          const id = route === "versioned" ? `${project.id}@0.0.1` : project.id;
          const response = await api.rawReq(
            "get",
            `/api/v1/loader/code/${route}?platform=react&projectId=${encodeURIComponent(id)}`,
            undefined,
            // A header for another project reaches the project permission check;
            // no header at all is rejected earlier by API authentication.
            {
              headers:
                credentials === "missing"
                  ? { "x-plasmic-api-project-tokens": "other-project:token" }
                  : headers(),
            },
          );
          expect(response.status()).toEqual(401);
          expect(await response.json()).toMatchObject({
            error: {
              message:
                "Project ID and/or project API token are missing or incorrect",
            },
          });
        },
      );
    },
  );

  describe("secret API token", () => {
    it.each([
      ["getProjectRev", (id: string) => `/api/v1/projects/${id}`],
      [
        "getProjectRevWithoutData",
        (id: string) => `/api/v1/projects/${id}/revision-without-data`,
      ],
    ])("is not exposed by %s", async (_name, mkUrl) => {
      const res = await api.rawReq(
        "get",
        mkUrl(project.id),
        undefined,
        withPublicToken(),
      );
      expect(res.status()).toEqual(200);

      // Sanity check that the public token really did authorize us, so that
      // the assertions below aren't passing on an error response.
      const body = await res.json();
      expect(body.project.id).toEqual(project.id);
      expect(body.project.projectApiToken).toEqual(publicToken);

      expect(body.project.secretApiToken).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain(secretToken);
    });

    it("grants write access, which the public token does not", async () => {
      // Establishes why leaking the secret token matters: it is a privilege
      // escalation from read-only to editor.
      const readOnly = await api.rawReq(
        "put",
        `/api/v1/projects/${project.id}`,
        { name: "renamed with public token" },
        withPublicToken(),
      );
      expect(readOnly.status()).toEqual(403);

      const readWrite = await api.rawReq(
        "put",
        `/api/v1/projects/${project.id}`,
        { name: "renamed with secret token" },
        {
          headers: {
            "x-plasmic-api-project-tokens": `${project.id}:${secretToken}`,
          },
        },
      );
      expect(readWrite.status()).toEqual(200);
    });

    it("is not returned by an update that did not regenerate it", async () => {
      // "content" is two levels below the "editor" required to regenerate the
      // token, but it is enough to rename a project.
      const res = await api.rawReq(
        "put",
        `/api/v1/projects/${project.id}`,
        { name: "renamed by a content creator" },
        asUser(contentUser),
      );
      expect(res.status()).toEqual(200);

      // `updateProject` wraps its response in a paywall envelope.
      const body = await res.json();
      expect(body.paywall).toEqual("pass");
      expect(body.response.project.name).toEqual(
        "renamed by a content creator",
      );
      expect(body.response.regeneratedSecretApiToken).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain(secretToken);
    });

    it("is returned by an update that regenerated it", async () => {
      const res = await api.rawReq(
        "put",
        `/api/v1/projects/${project.id}`,
        { regenerateSecretApiToken: true },
        asUser(user),
      );
      expect(res.status()).toEqual(200);

      const { response: body } = await res.json();
      expect(body.regeneratedSecretApiToken).toBeTruthy();
      expect(body.regeneratedSecretApiToken).not.toEqual(secretToken);
      // Still absent from the project itself.
      expect(body.project.secretApiToken).toBeUndefined();
    });
  });

  describe("unowned project", () => {
    /** A separate session that never logs in. */
    let anon: ApiTester;

    beforeEach(() => {
      anon = new ApiTester(baseURL);
    });

    afterEach(async () => {
      await anon.dispose();
    });

    it("is no longer viewable by others once claimed", async () => {
      // Anonymous users create unowned projects, as plasmic.app/ai does.
      const { csrf } = await api.req("get", "/api/v1/auth/csrf");
      const {
        project: { id: projectId },
      } = await api.req(
        "post",
        "/api/v1/projects",
        { name: "Copilot", isPublic: true },
        { headers: { "X-CSRF-Token": csrf } },
      );
      const projectUrl = `/api/v1/projects/${projectId}`;

      // Before it is claimed, anyone with the link can open it.
      const beforeClaim = await anon.rawReq("get", projectUrl);
      expect(beforeClaim.status()).toEqual(200);
      expect((await beforeClaim.json()).project.createdById).toBeNull();

      // The first logged-in user to open it claims it.
      const claim = await api.rawReq(
        "get",
        projectUrl,
        undefined,
        asUser(user),
      );
      expect(claim.status()).toEqual(200);
      const afterClaim = await api.rawReq(
        "get",
        projectUrl,
        undefined,
        asUser(user),
      );
      expect(afterClaim.status()).toEqual(200);
      expect((await afterClaim.json()).owner.id).toEqual(user.id);

      // Neither anonymous users nor other users can open it anymore.
      expect((await anon.rawReq("get", projectUrl)).status()).toEqual(401);
      expect(
        (
          await api.rawReq("get", projectUrl, undefined, asUser(contentUser))
        ).status(),
      ).toEqual(403);
    });
  });
});
