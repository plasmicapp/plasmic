/**
 * This module handles loading secrets from secrets.json.
 *
 * Plasmic should run without any secrets.json file.
 * But for testing some features, you'll need to set up certain variables.
 *
 * By default, secrets are read from ~/.plasmic/secrets.json.
 */

import { assert, ensure, uncheckedCast } from "@/wab/shared/common";
import fs from "fs";
import memoizeOne from "memoize-one";
import * as os from "os";

interface Secrets {
  google?: {
    /** AKA consumer key */
    clientId: string;
    /** AKA consumer secret */
    clientSecret: string;
  };
  airtableSso?: {
    clientId: string;
    clientSecret: string;
  };
  "google-sheets"?: {
    /** AKA consumer key */
    clientId: string;
    /** AKA consumer secret */
    clientSecret: string;
  };
  encryptionKey?: string;
  encryptionKeyV2?: string;
  resendApiKey?: string;
  smtpAuth?: {
    user: string;
    pass: string;
  };
  openaiApiKey?: string;
  anthropicApiKey?: string;
  github?: {
    appId: number;
    privateKey: string;
    oauth: {
      clientId: string;
      clientSecret: string;
    };
  };
  stripe?: {
    secretKey: string;
  };
  vercel?: {
    plasmicHostingSecret: string;
    projectId: string;
    teamId: string;
    authBearerToken: string;
  };
  discourse?: {
    discourseConnectSecret?: string;
    apiKey?: string;
  };
  clickhouse?: {
    host: string;
    port: number;
    username: string;
    password: string;
    database?: string;
  };
}

const devEncryptionKeyV2 = "ab".repeat(32);

const readEncryptionKeys = memoizeOne(() => {
  const {
    encryptionKey: legacy = "fake",
    encryptionKeyV2: v2 = devEncryptionKeyV2,
  } = loadSecrets();
  return { legacy, v2 };
});

export function validateEncryptionKeys() {
  const { legacy, v2 } = readEncryptionKeys();
  if (process.env.NODE_ENV === "production") {
    assert(
      legacy !== "fake" && v2 !== devEncryptionKeyV2,
      "Production requires both encryption keys",
    );
  }
  assert(typeof legacy === "string" && legacy.trim(), "Missing encryptionKey");
  assert(
    typeof v2 === "string" && /^[0-9a-f]{64}$/.test(v2),
    "Expected 32-byte hex encryptionKeyV2",
  );
  assert(legacy.toLowerCase() !== v2, "Encryption keys must be distinct");
}

// Jobs can use encrypted columns without going through server startup.
export function getEncryptionKeys() {
  validateEncryptionKeys();
  return readEncryptionKeys();
}

export function getGoogleClientId() {
  return loadSecrets().google?.clientId ?? "fake";
}

export function getGoogleClientSecret() {
  return loadSecrets().google?.clientSecret ?? "fake";
}

export function getResendApiKey() {
  return process.env.RESEND_API_KEY || loadSecrets().resendApiKey;
}

export function getSmtpAuth() {
  const { EMAIL_SMTP_USER: user, EMAIL_SMTP_PASSWORD: pass } = process.env;
  return user && pass ? { user, pass } : loadSecrets().smtpAuth;
}

export function getGithubSecrets() {
  return loadSecrets().github;
}

export function getStripeSecrets() {
  return loadSecrets().stripe;
}

export function getAirtableSsoSecrets() {
  return loadSecrets().airtableSso;
}

export function getGoogleSheetsClientId() {
  return loadSecrets()["google-sheets"]?.clientId;
}

export function getGoogleSheetsClientSecret() {
  return loadSecrets()["google-sheets"]?.clientSecret;
}

export function getOpenaiApiKey() {
  return loadSecrets().openaiApiKey;
}

export function getAnthropicApiKey() {
  return loadSecrets().anthropicApiKey;
}

export function getDiscourseConnectSecret() {
  return ensure(
    loadSecrets().discourse?.discourseConnectSecret,
    "DiscourseConnect secret required",
  );
}

export function getDiscourseApiKey() {
  return ensure(loadSecrets().discourse?.apiKey, "Discourse API key required");
}

export function getVercelSecrets() {
  return ensure(loadSecrets().vercel, "Vercel secrets required");
}

export function getClickhouseSecrets() {
  return loadSecrets().clickhouse;
}

export function loadSecrets(): Secrets {
  const path =
    process.env.PLASMIC_SECRETS_FILE || `${os.homedir()}/.plasmic/secrets.json`;
  try {
    return uncheckedCast<Secrets>(
      JSON.parse(fs.readFileSync(path, { encoding: "utf8" })),
    );
  } catch {
    return {};
  }
}
