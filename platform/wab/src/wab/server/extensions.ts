import { Config } from "@/wab/server/config";
import { Actor } from "@/wab/server/db/DbMgr";
import { Mailer } from "@/wab/server/emails/Mailer";
import { Team, User as UserEnt } from "@/wab/server/entities/Entities";
import { TimingStore } from "@/wab/server/timing-util";
import { PlasmicWorkerPool } from "@/wab/server/workers/pool";
import { ProjectIdAndToken } from "@/wab/shared/ApiSchema";
import { Bundler } from "@/wab/shared/bundler";
import { DEVFLAGS } from "@/wab/shared/devflags";
import { Analytics } from "@/wab/shared/observability/Analytics";
import type { Server as SocketIoServer } from "socket.io";
import { Connection, EntityManager } from "typeorm";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    export interface Application {
      analytics: Analytics;
    }
    // Merge our User with passport's User
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    export interface User extends UserEnt {}
    export interface Request {
      /** TypeORM connection for this request. */
      con: Connection;
      /** TypeORM manager when not in transaction. */
      noTxMgr: EntityManager;
      /** TypeORM manager when in transaction. */
      txMgr?: EntityManager;
      /**
       * Function that allows current transaction to be rolledback.
       * @deprecated DO NOT USE
       */
      txRollback?: () => void;
      user?: User;
      bundler: Bundler;
      mailer: Mailer;
      apiTeam?: Team; // For when acting with team api token
      socketio: SocketIoServer;
      config: Config;
      devflags: typeof DEVFLAGS;
      workerpool: PlasmicWorkerPool;
      timingStore: TimingStore | undefined;
      startTime?: bigint;
      id?: string;
      promLabels: {
        projectId?: string;
      };
      analytics: Analytics;
    }
  }
}
declare module "socket.io/dist/socket-types" {
  export interface Handshake {
    user?: SocketUser;
  }
}

export interface SocketUser {
  actor: Actor;
  projectIdAndTokens?: ProjectIdAndToken[];
}

// Node 24 supports AES-SIV, but @types/node omits its authentication tag methods.
declare module "crypto" {
  function createCipheriv(
    algorithm: "aes-256-siv",
    key: Buffer,
    iv: null,
  ): Cipheriv & Pick<CipherGCM, "getAuthTag">;

  function createDecipheriv(
    algorithm: "aes-256-siv",
    key: Buffer,
    iv: null,
  ): Decipheriv & Pick<DecipherGCM, "setAuthTag">;
}
