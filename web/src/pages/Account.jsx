import { useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Copy } from "lucide-react";
import { Alert, BackLink, Button, Card, CardContent, CardHeader, CardTitle, IconButton, Input, LoadingState, TextLink, useNotifications } from "@kasumi/ui";
import { Logo } from "@/brand/Logo.jsx";
import { COPY } from "@/copy.js";
import { api } from "@/lib/api.js";
import { useAuth } from "@/lib/auth.jsx";
import { useCopy } from "@/lib/hooks.js";

const C = COPY.account;
const E = COPY.auth.errors;

function Profile({ user, setUser }) {
  const { notify } = useNotifications();
  const [name, setName] = useState(user.name);
  const save = async (e) => {
    e.preventDefault();
    try {
      setUser((await api.rename(name)).user);
      notify(C.saved, "success");
    } catch (err) {
      notify(E[err.code] ?? E.default, "error");
    }
  };
  return (
    <form onSubmit={save} className="flex items-end gap-2">
      <Input label={C.name} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} containerClassName="flex-1" />
      <Button type="submit" variant="outline" disabled={!name.trim() || name.trim() === user.name}>
        {C.save}
      </Button>
    </form>
  );
}

function Password({ expired, setUser }) {
  const navigate = useNavigate();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.changePassword(current, next);
      setUser(null);
      navigate("/signin", { replace: true, state: { message: C.changed } });
    } catch (err) {
      setError(E[err.code] ?? E.default);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      {expired && <Alert tone="warning">{C.expired}</Alert>}
      <Input label={C.current} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
      <Input label={C.next} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} hint={COPY.auth.errors.weak_password} />
      {error && <Alert tone="error" variant="inline">{error}</Alert>}
      <Button type="submit" loading={busy} disabled={!current || next.length < 10} className="self-start">
        {C.change}
      </Button>
    </form>
  );
}

function TwoStep({ user, setUser }) {
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const begin = async () => setSetup(await api.beginTotp());
  const submit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      const out = user.totp ? await api.disableTotp(code.trim()) : await api.confirmTotp(code.trim());
      setUser(out.user);
      setSetup(null);
      setCode("");
    } catch {
      setError(E.invalid);
    }
  };
  const codeForm = (
    <form onSubmit={submit} className="flex items-end gap-2">
      <Input label={C.code} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} error={error || undefined} />
      <Button type="submit" variant={user.totp ? "destructive" : "primary"} disabled={code.trim().length !== 6}>
        {user.totp ? C.turnOff : C.turnOn}
      </Button>
    </form>
  );
  if (user.totp) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">{C.twoStepOn}</p>
        {codeForm}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-fg-muted">{C.twoStepOff}</p>
      {setup ? (
        <>
          <p className="text-sm text-fg">{C.setUpBody}</p>
          <p className="break-all rounded-lg bg-surface-muted p-3 font-mono text-sm text-fg" data-testid="totp-key">
            {setup.secret}
          </p>
          <TextLink href={setup.uri}>{C.openLink}</TextLink>
          {codeForm}
        </>
      ) : (
        <Button variant="outline" onClick={begin} className="self-start">
          {C.setUp}
        </Button>
      )}
    </div>
  );
}

function Calendar() {
  const [url, setUrl] = useState(null);
  const copy = useCopy();
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-fg-muted">{C.calendarBody}</p>
      {url && (
        <div className="flex items-center gap-2 rounded-lg bg-surface-muted p-3">
          <span className="flex-1 break-all font-mono text-sm text-fg" data-testid="feed-url">
            {url}
          </span>
          <IconButton icon={Copy} label={C.copyLink} variant="ghost" onClick={() => copy(url, C.copied)} />
        </div>
      )}
      <Button variant="outline" onClick={async () => setUrl((await api.newFeed()).url)} className="self-start">
        {url ? C.resetLink : C.makeLink}
      </Button>
    </div>
  );
}

export function Account() {
  const { user, loading, setUser } = useAuth();
  const [params] = useSearchParams();
  if (loading) return <LoadingState title={COPY.lobby.checking} />;
  if (!user) return <Navigate to="/signin?next=/account" replace />;
  const expired = user.passwordExpired || params.get("expired") === "1";

  const section = (title, body) => (
    <Card>
      <CardHeader>
        <CardTitle as="h2">{title}</CardTitle>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );

  return (
    <div className="min-h-full bg-canvas">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-4 py-4 sm:px-6">
        <Logo />
        <BackLink as={Link} to="/">
          {C.back}
        </BackLink>
      </header>
      <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 pb-16 sm:px-6">
        <h1 className="text-3xl font-semibold text-fg">{C.title}</h1>
        <p className="text-fg-muted">{user.email}</p>
        {section(C.password, <Password expired={expired} setUser={setUser} />)}
        {!expired && section(C.profile, <Profile user={user} setUser={setUser} />)}
        {!expired && section(C.twoStep, <TwoStep user={user} setUser={setUser} />)}
        {!expired && section(C.calendar, <Calendar />)}
      </main>
    </div>
  );
}
