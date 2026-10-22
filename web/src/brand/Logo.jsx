import { Link } from "react-router-dom";
import { BRAND } from "@/copy.js";

export function Logo({ to = "/" }) {
  return (
    <Link to={to} className="inline-flex items-center gap-2 rounded-md text-lg font-semibold text-fg focus-ring">
      <svg viewBox="0 0 32 32" className="h-8 w-8" aria-hidden="true">
        <rect width="32" height="32" rx="8" className="fill-accent" />
        <rect x="7" y="10" width="13" height="12" rx="3" className="fill-fg-on-accent" />
        <path d="M21 14.5l5-3v9l-5-3z" className="fill-fg-on-accent" />
      </svg>
      {BRAND}
    </Link>
  );
}
