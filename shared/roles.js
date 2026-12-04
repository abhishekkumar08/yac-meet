/*
 * Organization roles. The server checks can() on every admin route;
 * the UI uses the same table to hide what a role cannot do.
 */
export const ROLES = ["owner", "admin", "member"];

const PERMISSIONS = {
  "meetings.host": ["owner", "admin", "member"],
  "org.members": ["owner", "admin"],
  "org.branding": ["owner", "admin"],
  "org.settings": ["owner", "admin"],
  "org.audit": ["owner", "admin"],
  "org.export": ["owner", "admin"],
  "org.privacy": ["owner", "admin"],
  "org.network": ["owner", "admin"],
  "org.billing": ["owner"],
  "org.licence": ["owner"],
  "org.sso": ["owner"],
  "org.close": ["owner"],
};

export const can = (role, permission) => !!PERMISSIONS[permission]?.includes(role);

/* Admins manage members and admins; only an owner can touch owners or make one. */
export function canSetRole(actorRole, fromRole, toRole) {
  if (!ROLES.includes(toRole) || !can(actorRole, "org.members")) return false;
  if (actorRole === "owner") return true;
  return fromRole !== "owner" && toRole !== "owner";
}

export const permissionsOf = (role) => Object.keys(PERMISSIONS).filter((p) => can(role, p));
