import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(undefined);

  const refresh = useCallback(
    () =>
      api.me().then(
        ({ user: u }) => setUser(u),
        () => setUser(null),
      ),
    [],
  );

  useEffect(() => {
    refresh();
  }, [refresh]);

  const value = useMemo(
    () => ({
      user,
      loading: user === undefined,
      setUser,
      refresh,
      async signOut() {
        await api.signOut().catch(() => {});
        setUser(null);
      },
    }),
    [user, refresh],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
