import type { Permission } from "./lib/permissions.js";
import type { User } from "@prisma/client";

export interface AuthContext {
  user: User;
  permissions: Permission[];
  method: "session" | "bearer";
  sessionId?: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}
