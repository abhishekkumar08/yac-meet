import { useState } from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Alert, AuthShell, Button, CredentialsForm, Input } from "@kasumi/ui";
import { LogoMark } from "@/brand/Logo.jsx";
import { AUTH_COPY, BRAND, COPY } from "@/copy.js";
import { api } from "@/lib/api.js";
import { useAuth } from "@/lib/auth.jsx";

const A = COPY.auth;
const safeNext = (n) => (n && /^\/(?![/\\])/.test(n) && !n.includes("\\") ? n : "/");

export function SignIn() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const notice = useLocation().state?.message;
  const next = safeNext(params.get("next"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(null);
  const [code, setCode] = useState("");

  if (user) return <Navigate to={user.passwordExpired ? "/account?expired=1" : next} replace />;

  const finish = (u) => {
    setUser(u);
    navigate(u.passwordExpired ? "/account?expired=1" : next, { replace: true });
  };

  const submit = async ({ email, password, displayName }, { signupMode }) => {
    setBusy(true);
    setError("");
    try {
      const { user: u } = signupMode ? await api.signUp({ email, password, name: displayName }) : await api.signIn({ email, password });
      finish(u);
    } catch (err) {
      if (err.code === "totp_required") setPending({ email, password });
      else setError(A.errors[err.code] ?? A.errors.default);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      finish((await api.signIn({ ...pending, totp: code.trim() })).user);
    } catch (err) {
      setError(A.errors[err.code] ?? A.errors.default);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell appName={BRAND} tagline={A.tagline} highlights={A.highlights} logo={<LogoMark />}>
      {pending ? (
        <form onSubmit={verify} className="flex flex-col gap-4">
          <h1 className="text-2xl font-semibold text-fg">{A.totpTitle}</h1>
          <p className="text-fg-muted">{A.totpBody}</p>
          <Input label={A.totpLabel} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
          {error && <Alert tone="error" variant="inline">{error}</Alert>}
          <div className="flex justify-between">
            <Button type="button" variant="ghost" onClick={() => setPending(null)}>
              {A.back}
            </Button>
            <Button type="submit" loading={busy} disabled={code.trim().length !== 6}>
              {A.totpAction}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-4">
          {notice && <Alert tone="success">{notice}</Alert>}
          <CredentialsForm copy={AUTH_COPY} busy={busy} error={error} onSubmit={submit} requireConfirm />
        </div>
      )}
    </AuthShell>
  );
}
