"use client";

import { useCallback, useEffect, useState } from "react";

type Org = { id: string; name: string; plan: string; role: string; created_at: string };
type PendingInvite = { id: string; role: string; orgName: string; createdAt: string };
type Member = { user_id: string; role: string; email: string | null; created_at: string };
type Invite = { id: string; email: string; role: string; created_at: string };
type AuditEntry = {
  id: string;
  actor_email: string | null;
  action: string;
  details: Record<string, unknown> | null;
  created_at: string;
};

export function OrgsManager({ myUserId }: { myUserId: string }) {
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [pendingInvites, setPendingInvites] = useState<PendingInvite[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    myRole: string;
    members: Member[];
    invites: Invite[];
    audit: AuditEntry[];
  } | null>(null);
  const [newOrgName, setNewOrgName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadOrgs = useCallback(async () => {
    const res = await fetch("/api/orgs");
    const data = await res.json();
    if (res.ok) {
      setOrgs(data.orgs);
      setPendingInvites(data.pendingInvites);
    }
  }, []);

  const loadDetail = useCallback(async (orgId: string) => {
    const res = await fetch(`/api/orgs/${orgId}`);
    const data = await res.json();
    if (res.ok) {
      setDetail({
        myRole: data.myRole,
        members: data.members,
        invites: data.invites,
        audit: data.audit,
      });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/orgs")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setOrgs(data.orgs);
          setPendingInvites(data.pendingInvites);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  function selectOrg(orgId: string) {
    if (selected === orgId) {
      setSelected(null);
      setDetail(null);
    } else {
      setSelected(orgId);
      setDetail(null);
      loadDetail(orgId);
    }
  }

  async function call(path: string, init: RequestInit): Promise<boolean> {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(path, {
        headers: { "Content-Type": "application/json" },
        ...init,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Request failed");
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const selectedOrg = orgs.find((o) => o.id === selected);
  const isAdmin = detail?.myRole === "owner" || detail?.myRole === "admin";

  return (
    <div className="space-y-6">
      {error && (
        <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
          {error}
        </p>
      )}

      {pendingInvites.length > 0 && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-5">
          <h2 className="font-serif font-semibold text-stone-900">Pending invitations</h2>
          <div className="mt-3 space-y-2">
            {pendingInvites.map((invite) => (
              <div key={invite.id} className="flex items-center justify-between gap-3 flex-wrap">
                <p className="text-sm text-stone-700">
                  <span className="font-medium">{invite.orgName}</span> invited you as{" "}
                  <span className="font-medium">{invite.role}</span>
                </p>
                <button
                  disabled={busy}
                  onClick={async () => {
                    if (await call(`/api/invites/${invite.id}/accept`, { method: "POST" })) {
                      await loadOrgs();
                    }
                  }}
                  className="rounded-md bg-indigo-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-900 disabled:opacity-60"
                >
                  Accept
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-lg border border-stone-200 bg-white p-5">
        <h2 className="font-serif font-semibold text-stone-900">Create an organization</h2>
        <p className="mt-1 text-xs text-stone-500">
          Share projects, libraries and chats with your lab, supervisor, or co-authors.
        </p>
        <form
          className="mt-3 flex gap-2 flex-wrap"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              await call("/api/orgs", {
                method: "POST",
                body: JSON.stringify({ name: newOrgName }),
              })
            ) {
              setNewOrgName("");
              await loadOrgs();
            }
          }}
        >
          <input
            required
            minLength={2}
            value={newOrgName}
            onChange={(e) => setNewOrgName(e.target.value)}
            placeholder="e.g. Molecular Ecology Lab"
            className="flex-1 min-w-48 rounded-md border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-700"
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-indigo-950 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-60"
          >
            Create
          </button>
        </form>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {orgs.map((org) => (
          <button
            key={org.id}
            onClick={() => selectOrg(org.id)}
            className={`rounded-lg border p-4 text-left transition-colors ${
              selected === org.id
                ? "border-indigo-900 bg-indigo-50/60"
                : "border-stone-200 bg-white hover:border-stone-300"
            }`}
          >
            <h3 className="font-serif font-semibold text-stone-900">{org.name}</h3>
            <p className="mt-1 text-xs text-stone-500">
              Your role: <span className="font-medium">{org.role}</span> · Plan:{" "}
              <span className="font-medium">{org.plan}</span>
            </p>
          </button>
        ))}
        {orgs.length === 0 && (
          <p className="text-sm text-stone-500 sm:col-span-2 lg:col-span-3">
            You are not in any organization yet.
          </p>
        )}
      </div>

      {selectedOrg && detail && (
        <div className="rounded-lg border border-stone-200 bg-white p-5 space-y-6">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h2 className="font-serif text-lg font-semibold text-stone-900">
              {selectedOrg.name}
            </h2>
            {detail.myRole === "owner" && (
              <button
                disabled={busy}
                onClick={async () => {
                  if (
                    !confirm(
                      "Delete this organization? Shared projects revert to their creators' personal projects."
                    )
                  )
                    return;
                  if (await call(`/api/orgs/${selectedOrg.id}`, { method: "DELETE" })) {
                    setSelected(null);
                    await loadOrgs();
                  }
                }}
                className="text-sm text-stone-400 hover:text-red-700"
              >
                Delete organization
              </button>
            )}
          </div>

          <div>
            <h3 className="text-sm font-semibold text-stone-800">Members</h3>
            <div className="mt-2 divide-y divide-stone-100">
              {detail.members.map((member) => (
                <div
                  key={member.user_id}
                  className="py-2 flex items-center justify-between gap-3 flex-wrap"
                >
                  <p className="text-sm text-stone-700">
                    {member.email ?? member.user_id}
                    {member.user_id === myUserId && (
                      <span className="text-stone-400"> (you)</span>
                    )}
                  </p>
                  <div className="flex items-center gap-2">
                    {isAdmin && member.role !== "owner" ? (
                      <select
                        value={member.role}
                        disabled={busy}
                        onChange={async (e) => {
                          if (
                            await call(`/api/orgs/${selectedOrg.id}/members`, {
                              method: "PATCH",
                              body: JSON.stringify({
                                userId: member.user_id,
                                role: e.target.value,
                              }),
                            })
                          ) {
                            await loadDetail(selectedOrg.id);
                          }
                        }}
                        className="rounded-md border border-stone-300 px-2 py-1 text-xs"
                      >
                        <option value="member">member</option>
                        <option value="admin">admin</option>
                      </select>
                    ) : (
                      <span className="text-xs font-medium text-stone-500 rounded-full border border-stone-200 px-2 py-0.5">
                        {member.role}
                      </span>
                    )}
                    {member.role !== "owner" &&
                      (isAdmin || member.user_id === myUserId) && (
                        <button
                          disabled={busy}
                          onClick={async () => {
                            const self = member.user_id === myUserId;
                            if (!confirm(self ? "Leave this organization?" : "Remove this member?"))
                              return;
                            if (
                              await call(`/api/orgs/${selectedOrg.id}/members`, {
                                method: "DELETE",
                                body: JSON.stringify({ userId: member.user_id }),
                              })
                            ) {
                              if (self) {
                                setSelected(null);
                                await loadOrgs();
                              } else {
                                await loadDetail(selectedOrg.id);
                              }
                            }
                          }}
                          className="text-xs text-stone-400 hover:text-red-700"
                        >
                          {member.user_id === myUserId ? "Leave" : "Remove"}
                        </button>
                      )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {isAdmin && (
            <div>
              <h3 className="text-sm font-semibold text-stone-800">Invite a member</h3>
              <form
                className="mt-2 flex gap-2 flex-wrap"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (
                    await call(`/api/orgs/${selectedOrg.id}/invites`, {
                      method: "POST",
                      body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
                    })
                  ) {
                    setInviteEmail("");
                    await loadDetail(selectedOrg.id);
                  }
                }}
              >
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="colleague@university.edu"
                  className="flex-1 min-w-48 rounded-md border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-700"
                />
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as "member" | "admin")}
                  className="rounded-md border border-stone-300 px-2 py-2 text-sm"
                >
                  <option value="member">member</option>
                  <option value="admin">admin</option>
                </select>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-md bg-indigo-950 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-900 disabled:opacity-60"
                >
                  Invite
                </button>
              </form>
              <p className="mt-1.5 text-xs text-stone-500">
                The invitee signs in with this email and accepts the invitation on their
                Organizations page.
              </p>

              {detail.invites.length > 0 && (
                <div className="mt-3 space-y-1.5">
                  {detail.invites.map((invite) => (
                    <div
                      key={invite.id}
                      className="flex items-center justify-between gap-3 text-sm text-stone-600"
                    >
                      <span>
                        {invite.email} · {invite.role} · pending
                      </span>
                      <button
                        disabled={busy}
                        onClick={async () => {
                          if (
                            await call(`/api/orgs/${selectedOrg.id}/invites`, {
                              method: "DELETE",
                              body: JSON.stringify({ inviteId: invite.id }),
                            })
                          ) {
                            await loadDetail(selectedOrg.id);
                          }
                        }}
                        className="text-xs text-stone-400 hover:text-red-700"
                      >
                        Revoke
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {isAdmin && detail.audit.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-stone-800">Audit trail</h3>
              <div className="mt-2 max-h-64 overflow-y-auto divide-y divide-stone-100">
                {detail.audit.map((entry) => (
                  <div key={entry.id} className="py-1.5 text-xs text-stone-600">
                    <span className="font-mono text-stone-400">
                      {new Date(entry.created_at).toLocaleString()}
                    </span>{" "}
                    · <span className="font-medium">{entry.actor_email ?? "unknown"}</span> ·{" "}
                    {entry.action}
                    {entry.details && (
                      <span className="text-stone-400">
                        {" "}
                        {Object.entries(entry.details)
                          .map(([k, v]) => `${k}=${String(v)}`)
                          .join(", ")}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
