/*
 * Who may join a meeting, and with which limits.
 * - The org must be usable (not read-only: closing, unpaid, trial over, licence expired).
 * - If the org turned off outside guests, only signed-in members of that org may join;
 *   everyone else is told the meeting does not exist.
 * - Limits come from the org's plan and settings.
 */
export async function joinPolicy({ orgs, billing, meeting, user }) {
  const org = await orgs.get(meeting.orgId);
  if (!org) return { error: "not_found" };
  const member = !!user && user.orgId === org.id;
  if (!org.settings.externalGuests && !member) return { error: "not_found" };
  const access = await billing.access(org);
  if (access.readOnly) return { error: "unavailable" };
  return {
    isOwner: member && meeting.ownerId === user.id,
    waitingRoom: org.settings.waitingRoomDefault,
    limits: {
      participants: access.plan.limits.participants,
      meetingMinutes: access.plan.limits.meetingMinutes,
      recording: access.plan.features.recording && org.settings.recording,
      breakouts: access.plan.features.breakouts,
    },
  };
}

/* The same guest rule for the HTTP meeting lookup: outsiders get a 404 when guests are off. */
export async function visibleMeeting({ orgs, meeting, user }) {
  if (!meeting) return null;
  const org = await orgs.get(meeting.orgId);
  if (!org) return null;
  if (!org.settings.externalGuests && user?.orgId !== org.id) return null;
  return { meeting, org };
}
