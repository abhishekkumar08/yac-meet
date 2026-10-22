import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@kasumi/ui";
import { Logo } from "@/brand/Logo.jsx";
import { COPY } from "@/copy.js";

const G = COPY.gone;
const BACK_HOME_S = 60;

export function Gone({ reason = "not_found", onRejoin }) {
  const navigate = useNavigate();
  const text = G[reason] ?? G.invalid;
  const [left, setLeft] = useState(BACK_HOME_S);

  useEffect(() => {
    const t = setInterval(() => setLeft((s) => s - 1), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (left <= 0) navigate("/");
  }, [left, navigate]);

  return (
    <div className="flex min-h-full flex-col bg-canvas">
      <header className="px-4 py-4 sm:px-6">
        <Logo />
      </header>
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="text-3xl font-semibold text-fg" data-testid="gone-title">
          {text.title}
        </h1>
        <p className="max-w-md text-fg-muted">{text.body}</p>
        <div className="flex gap-3">
          {onRejoin && (
            <Button variant="outline" onClick={onRejoin}>
              {G.rejoin}
            </Button>
          )}
          <Button as={Link} to="/">
            {G.home}
          </Button>
        </div>
        <p className="text-sm text-fg-subtle" role="timer">
          {left}s
        </p>
      </main>
    </div>
  );
}
