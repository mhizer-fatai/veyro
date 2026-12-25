import { useMemo, useState } from "react";
import { api } from "../lib/api";
import { formatDateTime, shortAddress, timeAgo } from "../lib/format";
import { useDocumentTitle, useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { AuditEntry } from "../lib/types";
import { Icon } from "../components/Icon";
import {
  Button,
  CopyButton,
  EmptyState,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  Select,
} from "../components/ui";

function actionTone(action: string): "emerald" | "amber" | "red" | "navy" | "neutral" {
  if (/(CANCELLED|REVOKED|FAILED)/.test(action)) return "red";
  if (/(CREATED|APPROVED|EXECUTED|PAID|SENT|REACTIVATED)/.test(action)) return "emerald";
  if (/(SUBMITTED|REQUESTED|GRANTED)/.test(action)) return "amber";
  if (/(UPDATED|ADDED)/.test(action)) return "navy";
  return "neutral";
}

function actionLabel(action: string): string {
  return action
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function metaSummary(metadata: Record<string, unknown>): string {
  const entries = Object.entries(metadata ?? {});
  if (entries.length === 0) return "No extra details";
  return entries
    .slice(0, 3)
    .map(([key, value]) => {
      const shown =
        value === null || value === undefined
          ? "—"
          : typeof value === "object"
            ? JSON.stringify(value)
            : String(value);
      return `${key}: ${shown.length > 28 ? `${shown.slice(0, 25)}…` : shown}`;
    })
    .join(" · ");
}

export function AuditLog() {
  useDocumentTitle("Audit log");
  const { currentOrg } = useSession();
  const orgId = currentOrg!.id;

  const [query, setQuery] = useState("");
  const [entityType, setEntityType] = useState("ALL");

  const state = useLoad(async () => {
    const response = await api.audit.list(orgId, { limit: 100 });
    return response;
  }, [orgId]);

  const items = useMemo(() => state.data?.items ?? [], [state.data]);
  const entityTypes = useMemo(
    () => [...new Set(items.map((item) => item.entityType).filter((value): value is string => Boolean(value)))].sort(),
    [items],
  );
  const actions = useMemo(() => [...new Set(items.map((item) => item.action))].sort(), [items]);

  const q = query.trim().toLowerCase();
  const filtered = items.filter((entry) => {
    if (entityType !== "ALL" && entry.entityType !== entityType) return false;
    if (!q) return true;
    return (
      entry.action.toLowerCase().includes(q) ||
      actionLabel(entry.action).toLowerCase().includes(q) ||
      (entry.actorWallet ?? "").toLowerCase().includes(q) ||
      (entry.entityId ?? "").toLowerCase().includes(q) ||
      JSON.stringify(entry.metadata ?? {}).toLowerCase().includes(q)
    );
  });

  const total = state.data?.total ?? 0;

  return (
    <>
      <PageHeader
        eyebrow="Controls"
        title="Audit log"
        subtitle="An append-only record of every privileged action. Metadata only — no amounts, no decrypted values, ever."
        actions={
          <Button variant="ghost" size="sm" icon="refresh" onClick={state.reload} loading={state.loading}>
            Refresh
          </Button>
        }
      />

      <div className="info-strip">
        <Icon name="lock" size={16} />
        <p>
          <strong>Metadata only.</strong> Entries record who acted, on what and when, plus non-sensitive fields like
          wallet addresses, transaction hashes, roles and labels. Payroll and invoice amounts are never logged here.
        </p>
      </div>

      {state.loading && !state.data ? (
        <LoadingBlock label="Loading audit log…" />
      ) : state.error && !state.data ? (
        <ErrorBlock message={state.error} onRetry={state.reload} />
      ) : (
        <div className="panel panel--flush">
          <div className="panel__tabs panel__tabs--split">
            <div className="panel__tabs-static">
              <span className="pill pill--navy pill--dot">{total} total events</span>
              {total > items.length && <span className="muted">showing the latest {items.length}</span>}
            </div>
            <div className="panel__filter">
              <div className="search-field search-field--wide">
                <Icon name="search" size={15} />
                <input
                  type="search"
                  className="search-field__input"
                  placeholder="Search action, wallet, entity, metadata…"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  aria-label="Search audit log"
                  list="audit-actions"
                />
                <datalist id="audit-actions">
                  {actions.map((action) => (
                    <option key={action} value={action} />
                  ))}
                </datalist>
              </div>
              <Select
                aria-label="Filter by entity type"
                value={entityType}
                onChange={(event) => setEntityType(event.target.value)}
              >
                <option value="ALL">All entity types</option>
                {entityTypes.map((type) => (
                  <option key={type} value={type}>
                    {actionLabel(type)}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon="fileText"
              title={items.length === 0 ? "No audit events yet" : "No events match your filters"}
              description={
                items.length === 0
                  ? "Privileged actions — creating runs, approvals, member changes, auditor grants and gas drips — will appear here as they happen."
                  : "Try a different search term or entity type."
              }
              action={
                items.length > 0 ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setQuery("");
                      setEntityType("ALL");
                    }}
                  >
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="table-wrap">
              <table className="table table--audit">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Actor</th>
                    <th>Action</th>
                    <th>Entity</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((entry: AuditEntry) => (
                    <tr key={entry.id}>
                      <td className="nowrap">
                        <div className="cell-strong">{formatDateTime(entry.createdAt)}</div>
                        <div className="cell-sub">{timeAgo(entry.createdAt)}</div>
                      </td>
                      <td>
                        {entry.actorWallet ? (
                          <span className="actor-cell">
                            <span className="mono" title={entry.actorWallet}>
                              {shortAddress(entry.actorWallet, 6, 4)}
                            </span>
                            <CopyButton text={entry.actorWallet} label="Copy actor wallet" />
                          </span>
                        ) : (
                          <span className="muted">System</span>
                        )}
                      </td>
                      <td>
                        <span className={`action-chip action-chip--${actionTone(entry.action)}`} title={entry.action}>
                          {actionLabel(entry.action)}
                        </span>
                      </td>
                      <td>
                        <div className="cell-sub">{entry.entityType ? actionLabel(entry.entityType) : "—"}</div>
                        {entry.entityId && (
                          <div className="mono cell-sub" title={entry.entityId}>
                            {shortAddress(entry.entityId, 8, 6)}
                          </div>
                        )}
                      </td>
                      <td className="audit-details">
                        {entry.metadata && Object.keys(entry.metadata).length > 0 ? (
                          <details className="audit-meta">
                            <summary>{metaSummary(entry.metadata)}</summary>
                            <pre>{JSON.stringify(entry.metadata, null, 2)}</pre>
                          </details>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </>
  );
}
