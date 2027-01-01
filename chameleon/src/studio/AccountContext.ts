import { createContext, useContext } from "react";
import type { Piicasso, Session, Workspace } from "../../../sdk/index.js";

type Account = {
  user: NonNullable<Session["user"]>;
  active: Workspace;
  client: Piicasso;
  workspaces: Workspace[];
  update: (s: Session) => void;
  leave: () => Promise<void>;
};
export const Context = createContext<Account | null>(null);
export const useAccount = () => useContext(Context)!;
