import { extractSsoConfig } from "@/wab/server/auth/passport-cfg";
import { hasBlockedEmailDomain } from "@/wab/server/auth/signup-policy";
import { doLogin, doLogout } from "@/wab/server/auth/util";
import {
  DbMgr,
  MismatchPasswordError,
  PasswordTooLongError,
  PwnedPasswordError,
  WeakPasswordError,
  generateSecretToken,
} from "@/wab/server/db/DbMgr";
import { sendResetPasswordEmail } from "@/wab/server/emails/reset-password-email";
import { sendEmailVerificationToUser } from "@/wab/server/emails/verification-email";
import { sendWelcomeEmail } from "@/wab/server/emails/welcome-email";
import { SsoConfig, User } from "@/wab/server/entities/Entities";
import "@/wab/server/extensions";
import { logger } from "@/wab/server/observability";
import { getPromotionCodeCookie } from "@/wab/server/routes/promo-code";
import {
  getUser,
  makeUserTraits,
  superDbMgr,
  userDbMgr,
} from "@/wab/server/routes/util";
import {
  BadRequestError,
  NotFoundError,
  PreconditionFailedError,
  UnauthorizedError,
} from "@/wab/shared/ApiErrors/errors";
import {
  ConfirmEmailRequest,
  ConfirmEmailResponse,
  ForgotPasswordResponse,
  GetEmailVerificationTokenRequest,
  GetEmailVerificationTokenResponse,
  ListAuthIntegrationsResponse,
  LoginResponse,
  ResetPasswordRequest,
  ResetPasswordResponse,
  SelfResponse,
  SendEmailVerificationResponse,
  SignUpRequest,
  SignUpResponse,
  UpdatePasswordResponse,
  UpdateSelfRequest,
} from "@/wab/shared/ApiSchema";
import { ensureType, uncheckedCast } from "@/wab/shared/common";
import { isGoogleAuthRequiredEmailDomain } from "@/wab/shared/devflag-utils";
import {
  ParsedEmailAddress,
  parseEmailAddress,
} from "@/wab/shared/email-address";
import { getPublicUrl } from "@/wab/shared/urls";
import * as Sentry from "@sentry/node";
import { NextFunction, Request, Response } from "express-serve-static-core";
import fs from "fs";
import passport from "passport";
import { AuthenticateOptionsGoogle } from "passport-google-oauth20";
import { IVerifyOptions } from "passport-local";
import { TokenError } from "passport-oauth2";

export function csrf(req: Request, res: Response, _next: NextFunction) {
  res.json({ csrf: res.locals._csrf });
}
export async function login(req: Request, res: Response, next: NextFunction) {
  logger.info(`logging in as email: ${req.body.email}`);
  await new Promise<void>((resolve) =>
    passport.authenticate(
      "local",
      (err: Error, user: User, _info: IVerifyOptions) =>
        (async () => {
          if (err || !user) {
            logger.error(`could not log in ${user}, ${err}`);
            res.json(
              ensureType<LoginResponse>({
                status: false,
                reason: "IncorrectLoginError",
              }),
            );
          } else {
            doLogin(req, user, (err2) => {
              if (err2) {
                return next(err2);
              }
              logger.info(
                `logged in as ${
                  getUser(req, { allowUnverifiedEmail: true }).email
                }`,
              );
              res.json(ensureType<LoginResponse>({ status: true, user }));
            });
          }
        })().then(() => resolve()),
    )(req, res, next),
  );
}

export async function createUserFull({
  mgr,
  email: parsedEmail,
  password,
  firstName,
  lastName,
  req,
  nextPath,
  noWelcomeEmailAndSurvey,
  appInfo,
}: {
  mgr: DbMgr;
  email: ParsedEmailAddress;
  password?: string;
  firstName: string;
  lastName: string;
  req: Request;
  nextPath?: string;
  noWelcomeEmailAndSurvey?: boolean;
  appInfo?: {
    appName: string;
    authorizationPath: string;
  };
}): Promise<User> {
  if (hasBlockedEmailDomain(parsedEmail)) {
    logger.info(
      `Blocked signup from email domain ${parsedEmail.normalizedDomain}`,
    );
    throw new BadRequestError();
  }
  const signUpPromotionCode = getPromotionCodeCookie(req);
  const user = await mgr.createUser({
    email: parsedEmail,
    password,
    firstName,
    lastName,
    signUpPromotionCode,
    ...(noWelcomeEmailAndSurvey != null
      ? {
          needsSurvey: !noWelcomeEmailAndSurvey,
        }
      : {}),
    needsTeamCreationPrompt: !noWelcomeEmailAndSurvey,
  });

  const emailVerificationToken = password
    ? await mgr.createEmailVerificationForUser(user)
    : null;

  if (!noWelcomeEmailAndSurvey) {
    if (!appInfo) {
      await sendWelcomeEmail(
        req,
        parsedEmail.normalized,
        emailVerificationToken,
        nextPath,
      );
    } else {
      // If we are dealing with an app, we don't want to send the welcome email.
      // Just a verification email.
      await sendEmailVerificationToUser(
        req,
        parsedEmail.normalized,
        emailVerificationToken ?? "",
        appInfo.authorizationPath,
        appInfo.appName,
      );
    }
  }

  req.analytics.identify(user.id, makeUserTraits(user));
  req.analytics.track("Create Plasmic user", {
    method: password ? "password" : "oauth",
  });
  return user;
}

export async function signUp(req: Request, res: Response, next: NextFunction) {
  const {
    email: rawEmail,
    password,
    firstName,
    lastName,
    nextPath,
    appInfo,
  } = uncheckedCast<SignUpRequest>(req.body);
  const mgr = superDbMgr(req);

  const parsedEmail =
    typeof rawEmail === "string" && parseEmailAddress(rawEmail);
  if (
    !parsedEmail ||
    typeof password !== "string" ||
    typeof firstName !== "string" ||
    !firstName.trim() ||
    typeof lastName !== "string" ||
    !lastName.trim()
  ) {
    res.json(
      ensureType<SignUpResponse>({
        status: false,
        reason:
          rawEmail && !parsedEmail ? "BadEmailError" : "MissingFieldsError",
      }),
    );
    return;
  }
  const { normalized: email } = parsedEmail;
  await mgr.logSignUpAttempt(email);

  if (isGoogleAuthRequiredEmailDomain(email, req.devflags)) {
    // plasmic.app users should sign up with Google.
    res.json(
      ensureType<SignUpResponse>({
        status: false,
        reason: "BadEmailError",
      }),
    );
    return;
  }

  const existingUser = await mgr.tryGetUserByEmail(email);
  if (existingUser) {
    const secret = await mgr.createResetPasswordForUser(existingUser);
    await sendResetPasswordEmail(
      req,
      email,
      secret,
      appInfo
        ? {
            appName: appInfo.appName,
            nextPath: appInfo.authorizationPath,
          }
        : undefined,
    );
    res.json(
      ensureType<SignUpResponse>({
        status: false,
        reason: "EmailSent",
      }),
    );
    return;
  }

  try {
    const user = await createUserFull({
      mgr,
      email: parsedEmail,
      password,
      firstName,
      lastName,
      req,
      nextPath,
      appInfo,
    });
    await new Promise<void>((resolve) => {
      doLogin(req, user, (err2) => {
        if (err2) {
          return next(err2);
        }
        resolve();
      });
    });

    res.json(ensureType<SignUpResponse>({ status: true, user }));
  } catch (error) {
    if (error instanceof WeakPasswordError) {
      res.json(
        ensureType<SignUpResponse>({
          status: false,
          reason: "WeakPasswordError",
        }),
      );
    } else if (error instanceof PwnedPasswordError) {
      res.json(
        ensureType<SignUpResponse>({
          status: false,
          reason: "PwnedPasswordError",
        }),
      );
    } else if (error instanceof PasswordTooLongError) {
      res.json(
        ensureType<SignUpResponse>({
          status: false,
          reason: "PasswordTooLongError",
        }),
      );
    } else {
      throw error;
    }
  }
}

export async function logout(req: Request, res: Response) {
  logger.info(
    `logging out as ${getUser(req, { allowUnverifiedEmail: true }).email}`,
  );
  await doLogout(req, res);
  res.json({});
}

export async function self(req: Request, res: Response) {
  const dbMgr = userDbMgr(req, { allowUnverifiedEmail: true });
  const user = getUser(req, { allowUnverifiedEmail: true });
  logger.info(`getting self info for ${user.email}`);
  const usesOauth = await dbMgr.isOauthUser(user.id);
  res.json(
    ensureType<SelfResponse>({
      user,
      usesOauth,
      observer: req.cookies?.["plasmic-observer"] === "true",
    }),
  );
}

export async function updateSelf(req: Request, res: Response) {
  const dbMgr = userDbMgr(req, { allowUnverifiedEmail: true });
  const user = await dbMgr.updateUser({
    id: getUser(req, { allowUnverifiedEmail: true }).id,
    ...uncheckedCast<UpdateSelfRequest>(req.body),
  });
  req.analytics.identify(user.id, makeUserTraits(user));
  res.json({});
}

export async function updateSelfPassword(req: Request, res: Response) {
  const superMgr = superDbMgr(req);
  const dbMgr = userDbMgr(req);
  if (isGoogleAuthRequiredEmailDomain(getUser(req).email, req.devflags)) {
    throw new BadRequestError("This account requires Google sign-in");
  }
  const oldPassword = (req.body.oldPassword as string) || "";
  const newPassword = (req.body.newPassword as string) || "";
  try {
    await dbMgr.updateSelfPassword(oldPassword, newPassword);
  } catch (error) {
    if (
      error instanceof WeakPasswordError ||
      error instanceof PwnedPasswordError ||
      error instanceof PasswordTooLongError ||
      error instanceof MismatchPasswordError
    ) {
      res.json(
        ensureType<UpdatePasswordResponse>({
          status: false,
          reason: error.name,
        }),
      );
      return;
    } else {
      throw error;
    }
  }
  await superMgr.deleteSessionsForUser(req.sessionID, getUser(req).id);

  res.json(
    ensureType<UpdatePasswordResponse>({
      status: true,
    }),
  );
}

export async function deleteSelf(req: Request, res: Response) {
  const mgr = userDbMgr(req, { allowUnverifiedEmail: true });
  const user = getUser(req);
  const teams = await mgr.getSolelyOwnedTeams();
  if (teams.length > 0) {
    throw new PreconditionFailedError(
      "Please transfer or delete organizations you own before deleting your account.",
    );
  }
  await mgr.deleteUser(user, false);
  await doLogout(req, res);
  res.json({});
}

export async function forgotPassword(req: Request, res: Response) {
  const { email, appName, nextPath } = req.body;

  const mgr = superDbMgr(req);
  const user = await mgr.tryGetUserByEmail(email);
  if (user && !isGoogleAuthRequiredEmailDomain(user.email, req.devflags)) {
    const secret = await mgr.createResetPasswordForUser(user);
    await sendResetPasswordEmail(
      req,
      user.email,
      secret,
      appName
        ? {
            appName,
            nextPath,
          }
        : undefined,
    );
  }

  // We don't respond differently when there is no user with the provided
  // email to avoid letting an atacker find out whether an email exists
  // in our database.

  res.json(ensureType<ForgotPasswordResponse>({ status: true }));
}

export async function resetPassword(req: Request, res: Response) {
  const { email, resetPasswordToken, newPassword } =
    ensureType<ResetPasswordRequest>(req.body);

  const mgr = superDbMgr(req);
  const user = await mgr.tryGetUserByEmail(email);

  if (!user || isGoogleAuthRequiredEmailDomain(user.email, req.devflags)) {
    res.json(
      ensureType<ResetPasswordResponse>({
        status: false,
        reason: "InvalidToken",
      }),
    );
    return;
  }

  const resetRequest = await mgr.getResetPassword(user, resetPasswordToken);
  if (!resetRequest) {
    res.json(
      ensureType<ResetPasswordResponse>({
        status: false,
        reason: "InvalidToken",
      }),
    );
    return;
  }

  const MILLIS_IN_TEN_MINUTES = 1000 * 60 * 10;
  const millisElapsed = new Date().valueOf() - resetRequest.createdAt.valueOf();
  if (millisElapsed > MILLIS_IN_TEN_MINUTES) {
    res.json(
      ensureType<ResetPasswordResponse>({
        status: false,
        reason: "InvalidToken",
      }),
    );
    return;
  }

  try {
    await mgr.updateUserPassword(user, newPassword);
  } catch (error) {
    if (error instanceof WeakPasswordError) {
      res.json(
        ensureType<ResetPasswordResponse>({
          status: false,
          reason: "WeakPasswordError",
        }),
      );
      return;
    }
    if (error instanceof PwnedPasswordError) {
      res.json(
        ensureType<ResetPasswordResponse>({
          status: false,
          reason: "PwnedPasswordError",
        }),
      );
      return;
    }
    if (error instanceof PasswordTooLongError) {
      res.json(
        ensureType<ResetPasswordResponse>({
          status: false,
          reason: "PasswordTooLongError",
        }),
      );
      return;
    }

    throw error;
  }

  await mgr.markResetPasswordUsed(resetRequest);
  await mgr.deleteSessionsForUser(req.sessionID, user.id);

  res.json(ensureType<ResetPasswordResponse>({ status: true }));
}

export async function confirmEmail(req: Request, res: Response) {
  const { email, token } = ensureType<ConfirmEmailRequest>(req.body);

  const mgr = userDbMgr(req, { allowUnverifiedEmail: true });
  const user = await mgr.tryGetUserByEmail(email);
  if (!user) {
    res.json(
      ensureType<ConfirmEmailResponse>({
        status: false,
        reason: "InvalidToken",
      }),
    );
    return;
  }

  const emailVerificationRequest = await mgr.compareEmailVerificationToken(
    user,
    token,
  );
  if (!emailVerificationRequest) {
    res.json(
      ensureType<ConfirmEmailResponse>({
        status: false,
        reason: "InvalidToken",
      }),
    );
    return;
  }

  await mgr.markEmailAsVerified(user);

  await mgr.deleteEmailVerificationRequestForUser(user);

  res.json(ensureType<ConfirmEmailResponse>({ status: true }));
}

export async function sendEmailVerification(req: Request, res: Response) {
  const { email, nextPath, appName } = req.body;

  const mgr = userDbMgr(req, { allowUnverifiedEmail: true });
  const user = await mgr.tryGetUserByEmail(email);
  if (user) {
    const token = await mgr.createEmailVerificationForUser(user);
    await sendEmailVerificationToUser(
      req,
      user.email,
      token,
      nextPath,
      appName,
    );
  }

  res.json(ensureType<SendEmailVerificationResponse>({ status: true }));
}

export async function getEmailVerificationToken(req: Request, res: Response) {
  const { email } = uncheckedCast<GetEmailVerificationTokenRequest>(req.body);

  const mgr = userDbMgr(req, { allowUnverifiedEmail: true });
  const user = await mgr.tryGetUserByEmail(email);

  // We store the token encrypted, so we don't have access to the token after the creation.
  // To get a valid token, we need to generate a new one.
  // If the user doesn't exist in our database, we generate a token only to don't respond differently.
  // This way, we avoid letting an attacker find out whether an email exists in our database.
  const token = user
    ? await mgr.createEmailVerificationForUser(user)
    : generateSecretToken().secret;

  res.json(
    ensureType<GetEmailVerificationTokenResponse>({
      status: true,
      token: token,
    }),
  );
}

export async function googleLogin(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const prompt = req.query.force ? { prompt: "consent" } : {};
  await new Promise<void>((resolve) =>
    passport.authenticate(
      "google",
      {
        ...prompt,
        accessType: "offline",
        scope: ["email", "profile", "openid"],
      } as AuthenticateOptionsGoogle,
      () => resolve(),
    )(req, res, next),
  );
}

async function handleOauthCallback(
  req: Request,
  res: Response,
  next: NextFunction,
  {
    ssoConfig,
    beforeLogin,
  }: {
    /**
     * Callback to do something before logging the user in.
     *
     * Return true to continue logging in.
     * Return false to stop. Callback is expected to respond.
     */
    beforeLogin?: (user: User) => Promise<boolean>;
    ssoConfig?: SsoConfig;
  },
) {
  const strategy = ssoConfig ? "sso" : "google";
  const provider = ssoConfig ? ssoConfig.provider : "google";
  const logPrefix = `auth: ${strategy}/${provider}`;
  await new Promise<void>((resolve) =>
    passport.authenticate(
      strategy,
      async (err: Error, user: User, info: IVerifyOptions) =>
        (async () => {
          logger.info(`${logPrefix} AUTH CALLBACK`, { err, user, info });
          if (err || !user) {
            const errName = `${err}`;
            // Denied consent or an expired/reused authorization code.
            if (
              !err ||
              (err instanceof TokenError && err.code === "invalid_grant")
            ) {
              logger.warn(`${logPrefix} could not auth: ${errName}`, { info });
            } else {
              logger.error(
                `${logPrefix} could not auth due to error: ${errName}`,
              );
              Sentry.captureException(err);
            }
            res.send(callbackHtml(errName));
            return;
          }

          if (beforeLogin) {
            const ok = await beforeLogin(user);
            if (!ok) {
              return;
            }
          }

          doLogin(req, user, (err2) => {
            if (err2) {
              return next(err2);
            }
            logger.info(`${logPrefix} logged in as: ${user.email}`);
            // Custom session time for specific sso configurations.
            if (
              !!ssoConfig &&
              typeof ssoConfig.config.maxAge === "number" &&
              ssoConfig.config.maxAge > 0
            ) {
              req.session.cookie.maxAge = ssoConfig.config.maxAge;
            }
            res.send(callbackHtml("Success"));
          });
        })().then(() => resolve()),
    )(req, res, next),
  );
}

export async function googleCallback(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  await handleOauthCallback(req, res, next, {
    beforeLogin: async (user: User) => {
      const mgr = superDbMgr(req);

      // If after the login, we still don't have a refresh_token, then try again
      // but this time forcing consent=prompt. This is pretty rare; normally, the first time
      // a user goes through an auth flow, we will get a refresh_token; subsequent logins via
      // oauth would not have refresh_token.  So that means we somehow missed storing the
      // refresh token the first time (possibly due to, say, InvalidOrg error, etc.)
      // In that case, we force the user to go through the oauth flow again with prompt=consent.
      // prompt=consent means we'll definitely get a refresh_token, but we don't always want
      // to do this because we don't want the user to have to go through the consent screen
      // just to log in normally.
      const oauthToken = await mgr.tryGetOauthToken(user.id, "google");
      if (!oauthToken || !oauthToken.token.refreshToken) {
        logger.info("auth: google: forcing consent...");
        // Annoyingly, there's no "clean" way to trigger a redirect directly to
        // the oauth provider, since passport.authenticate() reads req.query to
        // determine whether this .authenticate() call is the initial request or
        // the callback request.  So, we rely on redirecting to our own endpoint,
        // which in turn redirects us to the oauth provider.
        res.redirect(`/api/v1/auth/google?force=1`);
        return false;
      }

      return true;
    },
  });
}

async function extractApiTeam(req: Request) {
  const teamToken = req.headers["x-plasmic-team-token"];
  if (teamToken && typeof teamToken === "string") {
    const mgr = superDbMgr(req);
    const token = await mgr.getTeamApiToken(teamToken);
    if (token) {
      const team = await mgr.getTeamById(token.teamId);
      req.apiTeam = team;
      return team;
    }
  }
  return undefined;
}

/**
 * Checks if request is using a Team API token. Populates
 * req.apiTeam if so.
 */
export async function teamApiAuth(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  await extractApiTeam(req);
  next();
}

/**
 * Checks if request is using a Team API token, acting on behalf of
 * a specific user.  Populates req.apiTeam and req.user if so.
 */
export async function teamApiUserAuth(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const team = await extractApiTeam(req);
  if (team) {
    const externalId = req.headers["x-plasmic-external-user"];
    if (externalId && typeof externalId === "string") {
      const mgr = superDbMgr(req);
      const user = await mgr.tryGetUserByWhiteLabelId(team.id, externalId);
      if (!user) {
        throw new NotFoundError(`No external user found with ID ${externalId}`);
      }
      req.user = user;
    }
  }
  next();
}

/**
 * Returns true if request is not coming from our Studio app, but from
 * users explicitly using the REST API with credentials. These requests
 * should be exempt from csrf checks.
 */
export function isPublicApiRequest(req: Request) {
  return (
    // project ID and project tokens; mainly used from CLI
    req.body?.projectIdsAndTokens ||
    req.headers?.["x-plasmic-api-project-tokens"] ||
    // CMS
    req.headers?.["x-plasmic-api-cms-tokens"] ||
    // Team API token
    req.headers?.["x-plasmic-team-token"]
  );
}

export async function isValidSsoEmail(req: Request, res: Response) {
  const parsedEmail =
    typeof req.query.email === "string"
      ? parseEmailAddress(req.query.email)
      : null;
  if (parsedEmail) {
    const db = userDbMgr(req);
    const config = await db.getSsoConfigByDomain(parsedEmail.normalizedDomain);
    if (config) {
      res.json({ valid: true, tenantId: config.tenantId });
      return;
    }
  }
  res.json({ valid: false });
}

export async function ssoLogin(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  await new Promise<void>((resolve) =>
    passport.authenticate("sso", {}, (err: Error | null) => {
      if (err) {
        next(err);
      }
      resolve();
    })(req, res, next),
  );
}

export async function ssoCallback(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const ssoConfig = await extractSsoConfig(req);
  await handleOauthCallback(req, res, next, {
    ssoConfig,
  });
}

function callbackHtml(_authStatus: string) {
  const _publicUrl = getPublicUrl();

  // TODO Ideally we have something a bit safer.
  // Call eval() on callback.html, which isn't actually HTML.
  // callback.html is actually a template string, so it can access variables
  // in the current scope. See the "${JSON.stringify(var)}" in the "HTML".
  return eval(
    "`" +
      fs.readFileSync(__dirname + "/callback.html", { encoding: "utf8" }) +
      "`",
  );
}

export async function authApiTokenMiddleware(
  req: Request,
  res: Response | null,
  next: NextFunction,
) {
  const email = req.headers["x-plasmic-api-user"];
  const token = req.headers["x-plasmic-api-token"];

  if (process.env.NODE_ENV !== "production") {
    // If we're not in production we allow logging using password instead of
    // user token. That is used for tests (e.g. loader-tests).
    const password = req.headers["x-plasmic-api-password"];
    if (email && password) {
      const mgr = superDbMgr(req);
      const user = await mgr.tryGetUserByEmail(email as string);
      if (user && (await mgr.comparePassword(user.id, password as string))) {
        req.user = user;
        return next();
      }
    }
  }

  if (!email || !token) {
    return next();
  }

  const mgr = superDbMgr(req);
  const { apiToken, user } = await getApiTokenUser(
    mgr,
    email as string,
    token as string,
  );
  if (!apiToken) {
    throw new UnauthorizedError();
  }

  if (!user) {
    throw new UnauthorizedError(
      `Error - the email in plasmic.json (${email}) must match the email of the API token (${
        apiToken.user?.email || "<unknown>"
      }), which is the email you use to sign in to Plasmic.`,
    );
  }
  req.user = user;
  next();
}

export function apiAuth(
  req: Request,
  res: Response | null,
  next: NextFunction,
) {
  // Simply having a projectIdsAndTokens (even if it's empty/invalid) in the
  // body means we don't have to provide more user friendly checks. The actual
  // authorization depends on the specific projects accessed by the API method.
  if (req.body.projectIdsAndTokens) {
    return next();
  }
  if (req.headers["x-plasmic-api-project-tokens"]) {
    // same for if project tokens are specified as the headers
    return next();
  }
  if (req.headers["x-plasmic-api-cms-tokens"]) {
    // if cms tokens are specified, also allow
    return next();
  }
  if (req.user) {
    // If there's an authenticated user -- because this request was made from
    // within the Studio, or with x-plasmic-api-token/user pair -- then also allow.
    return next();
  }
  if (!req.headers["x-plasmic-api-token"]) {
    // not a API token requests
    throw new UnauthorizedError(
      "Missing API token - make sure your plasmic.auth have the 'token' field.",
    );
  }
  if (!req.headers["x-plasmic-api-user"]) {
    throw new UnauthorizedError(
      "Missing API user - make sure your plasmic.auth have the 'user' field.",
    );
  }

  throw new UnauthorizedError();
}

export async function getApiTokenUser(
  mgr: DbMgr,
  email: string,
  token: string,
) {
  const apiToken = await mgr.getPersonalApiToken(token as string);
  if (!apiToken) {
    return {};
  }

  const user = await mgr.tryGetUserByEmail(email as string);
  if (!user) {
    return { apiToken };
  }

  if (user.id !== apiToken.userId) {
    return { apiToken };
  }

  return { apiToken, user };
}

export async function airtableLogin(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  await new Promise<void>((resolve) =>
    passport.authenticate("airtable", {}, () => resolve())(req, res, next),
  );
}

export async function airtableCallback(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  await new Promise<void>((resolve) =>
    passport.authenticate(
      "airtable",
      async (err: Error, row: { id: string }, info: IVerifyOptions) =>
        (async () => {
          logger.error(`AUTH CALLBACK`, { err, row, info });
          if (err) {
            const errName = `${err}`;
            logger.error(`could not airtable auth due to error: ${errName}`);
            Sentry.captureException(err);
            res.send(callbackHtml(errName));
            return;
          }
          res.send(callbackHtml(`Success`));
        })().then(() => resolve()),
    )(req, res, next),
  );
}

export async function googleSheetsLogin(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const prompt = req.query.force ? { prompt: "consent" } : {};
  await new Promise<void>((resolve) =>
    passport.authenticate(
      "google-sheets",
      {
        ...prompt,
        accessType: "offline",
        scope: [
          "email",
          "profile",
          "openid",
          "https://www.googleapis.com/auth/spreadsheets",
        ],
      } as AuthenticateOptionsGoogle,
      () => resolve(),
    )(req, res, next),
  );
}

export async function googleSheetsCallback(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  await new Promise<void>((resolve) =>
    passport.authenticate(
      "google-sheets",
      async (err: Error, row: { id: string }, info: IVerifyOptions) =>
        (async () => {
          logger.error(`AUTH CALLBACK`, { err, row, info });
          if (err) {
            const errName = `${err}`;
            logger.error(`could not google-sheets due to error: ${errName}`);
            Sentry.captureException(err);
            res.send(callbackHtml(errName));
            return;
          }

          res.send(callbackHtml(`Success`));
        })().then(() => resolve()),
    )(req, res, next),
  );
}

export async function getUserAuthIntegrations(req: Request, res: Response) {
  const dbMgr = userDbMgr(req);
  const user = req.user;
  if (!user) {
    res.json({ providers: [] });
    return;
  }
  const providers = await dbMgr.getUserTokenProviders();
  res.json({
    providers: providers.map((p) => {
      return { name: p.provider, id: p.id };
    }),
  } as ListAuthIntegrationsResponse);
}
