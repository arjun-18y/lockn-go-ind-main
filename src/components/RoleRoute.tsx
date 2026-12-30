import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";

type Role = "admin" | "customer";

export function RoleRoute({ role, children }: { role: Role; children: JSX.Element }) {
  const [state, setState] = useState<"loading" | "allowed" | "denied" | "unauthenticated">("loading");

  useEffect(() => {
    let active = true;
    const validateSession = async (session: Awaited<ReturnType<typeof supabase.auth.getSession>>["data"]["session"]) => {
      if (!session) {
        if (active) setState("unauthenticated");
        return;
      }
      const check = role === "customer"
        ? supabase.rpc("can_access_customer_dashboard", { p_user_id: session.user.id })
        : supabase.rpc("has_role", { _user_id: session.user.id, _role: role });
      const { data: allowed, error } = await check;
      if (active) setState(!error && allowed ? "allowed" : "denied");
    };
    void supabase.auth.getSession().then(({ data }) => validateSession(data.session));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (_event === "SIGNED_OUT") void validateSession(null);
      else if (_event === "SIGNED_IN" || _event === "USER_UPDATED") {
        if (active) setState("loading");
        void validateSession(session);
      }
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [role]);

  if (state === "loading") return <div className="container mx-auto px-4 py-12" role="status">Checking access…</div>;
  if (state === "unauthenticated") return <Navigate to="/auth" replace />;
  if (state === "denied") return <Navigate to="/unauthorized" replace />;
  return children;
}
