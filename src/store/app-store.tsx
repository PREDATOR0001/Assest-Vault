"use client";

import * as React from "react";
import { addDays, todayISO } from "@/lib/dates";
import { summarizeEntry } from "@/lib/interest";
import { canEditRole, type AuthUser, type WorkspaceInfo, type WorkspaceRole } from "@/lib/auth-shared";
import { createSeedDatabase } from "@/services/mock-data";
import { loadDatabase, resetDatabase, saveDatabase } from "@/services/mock-api";
import {
  createDocumentRecord,
  type GenerateDocumentInput,
} from "@/services/documents";
import type {
  AppNotification,
  AppSettings,
  Asset,
  CollateralItem,
  Customer,
  Database,
  DocumentRecord,
  EntryStatus,
  EntryType,
  InterestMethod,
  LedgerEntry,
  MarketPrice,
  MaterialComponent,
  Payment,
  PaymentAllocation,
  PaymentMethod,
  PriceAlert,
  RateBasis,
  Workspace,
} from "@/types";

const WORKSPACE_KEY = "assetvault.workspace";
/** Local copy of a change that was rejected because a newer tab saved first. */
const STALE_EDIT_KEY = "assetvault.unsaved-conflict.v1";

function backupRejectedEdit(db: Database) {
  try {
    window.localStorage.setItem(STALE_EDIT_KEY, JSON.stringify({ at: new Date().toISOString(), db }));
  } catch {
    // Backup is best-effort.
  }
}

export interface CustomerInput {
  fullName: string;
  mobile: string;
  address: string;
  idType?: Customer["idType"];
  idNumber?: string;
  notes: string;
  status: Customer["status"];
}

export interface EntryInput {
  customerId: string;
  type: EntryType;
  entryDate: string;
  principalPaise: number;
  rateBp: number;
  rateBasis: RateBasis;
  interestMethod: InterestMethod;
  durationDays: number;
  dueDate: string;
  graceDays: number;
  additionalChargesPaise: number;
  notes: string;
  broker?: { name: string; mobile?: string; notes?: string };
  collateral: CollateralItem[];
  status?: EntryStatus;
}

export interface PaymentInput {
  entryId: string;
  date: string;
  amountPaise: number;
  method: PaymentMethod;
  kind?: Payment["kind"];
  reference: string;
  allocation: PaymentAllocation;
  notes: string;
}

export interface AssetInput {
  name: string;
  category: Asset["category"];
  components: MaterialComponent[];
  purchasePaise: number;
  purchaseDate: string;
  sellerName?: string;
  invoiceNumber?: string;
  photos: string[];
  notes: string;
  valuationMethod: Asset["valuationMethod"];
  manualValuePaise?: number;
  estimatedResalePct: number;
  status: Asset["status"];
}

interface AppContextValue {
  db: Database;
  hydrated: boolean;
  /** "postgres" when data is saved on the server, else browser-local demo. */
  storageMode: "postgres" | "local";
  /** True when sign-in is required (a database is connected). */
  authEnabled: boolean;
  /** True when DATA_ENCRYPTION_KEY is configured on the server. */
  fieldEncryptionEnabled: boolean;
  /** The signed-in account, or null in local demo mode. */
  currentUser: AuthUser | null;
  /** Workspaces the signed-in user may open. */
  workspaces: WorkspaceInfo[];
  /** ID of the currently active workspace on the server session. */
  activeWorkspaceId: string | null;
  /** Role in the active workspace. */
  workspaceRole: WorkspaceRole;
  /** False for viewers: the server rejects their writes too. */
  canEdit: boolean;
  /** True while another workspace is loading. */
  switchingWorkspace: boolean;
  storageError: string | null;
  dismissStorageError: () => void;
  /** True after a save was rejected because another tab saved newer data first. */
  conflictNotice: string | null;
  dismissConflictNotice: () => void;
  workspace: Workspace;
  setWorkspace: (w: Workspace) => void;
  switchToWorkspace: (workspaceId: string) => void;
  refreshWorkspaces: () => Promise<void>;
  reloadFromServer: () => Promise<void>;
  flushSave: () => Promise<void>;
  createCustomer: (input: CustomerInput) => Customer;
  updateCustomer: (id: string, input: CustomerInput) => void;
  createEntry: (input: EntryInput) => LedgerEntry;
  updateEntryNotes: (id: string, notes: string) => void;
  transitionEntry: (
    id: string,
    status: EntryStatus,
    opts: { reason: string; writeOffAmountPaise?: number },
  ) => void;
  addPayment: (input: PaymentInput) => Payment;
  reversePayment: (id: string, reason: string) => void;
  addAsset: (input: AssetInput) => Asset;
  updateAsset: (id: string, input: AssetInput) => void;
  sellAsset: (id: string, proceedsPaise: number, saleDate: string, notes: string) => void;
  addAlert: (input: Omit<PriceAlert, "id" | "createdAt">) => void;
  toggleAlert: (id: string) => void;
  removeAlert: (id: string) => void;
  updatePrices: (prices: MarketPrice[]) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: (workspace: Workspace) => void;
  generateDocument: (input: GenerateDocumentInput) => DocumentRecord;
  updateSettings: (settings: AppSettings) => void;
  resetDemo: () => void;
}

const AppContext = React.createContext<AppContextValue | null>(null);

function notify(
  db: Database,
  n: Omit<AppNotification, "id" | "at" | "read">,
): Database {
  const seq = (db.sequence.notification ?? 0) + 1;
  return {
    ...db,
    sequence: { ...db.sequence, notification: seq },
    notifications: [
      {
        ...n,
        id: `NTF-${String(seq).padStart(4, "0")}`,
        at: new Date().toISOString(),
        read: false,
      },
      ...db.notifications,
    ],
  };
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [db, setDb] = React.useState<Database>(() => createSeedDatabase());
  const [hydrated, setHydrated] = React.useState(false);
  const [storageMode, setStorageMode] = React.useState<"postgres" | "local">("local");
  const [storageError, setStorageError] = React.useState<string | null>(null);
  const [conflictNotice, setConflictNotice] = React.useState<string | null>(null);
  const conflictNoticeRef = React.useRef<string | null>(null);
  conflictNoticeRef.current = conflictNotice;
  const [authEnabled, setAuthEnabled] = React.useState(false);
  const [fieldEncryptionEnabled, setFieldEncryptionEnabled] = React.useState(false);
  const [currentUser, setCurrentUser] = React.useState<AuthUser | null>(null);
  const [workspaces, setWorkspaces] = React.useState<WorkspaceInfo[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = React.useState<string | null>(null);
  const [workspaceRole, setWorkspaceRole] = React.useState<WorkspaceRole>("owner");
  const [switchingWorkspace, setSwitchingWorkspace] = React.useState(false);
  const [workspace, setWorkspaceState] = React.useState<Workspace>("business");
  const saveTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSave = React.useRef<Database | null>(null);
  const pendingIdemKey = React.useRef<string | null>(null);
  const lastSavedDbRef = React.useRef<Database | null>(null);
  const modeRef = React.useRef<"postgres" | "local">("local");
  /** Server data version this tab is based on. Moves up with each saved change. */
  const revRef = React.useRef<number | null>(null);
  /** Serialises saves so two saves never run at the same time. */
  const savingRef = React.useRef(false);
  const inFlightSaveRef = React.useRef<Promise<void> | null>(null);
  /** Name written into history entries for changes made by the signed-in user. */
  const actorNameRef = React.useRef("A. Menon");
  actorNameRef.current = currentUser?.name || "A. Menon";
  const roleRef = React.useRef<WorkspaceRole>("owner");
  roleRef.current = workspaceRole;

  const flushSave = React.useCallback(async () => {
    // Wait for any in-flight save to settle first; loop afterward if another
    // edit was queued while the previous save was still running.
    if (savingRef.current) {
      if (inFlightSaveRef.current) await inFlightSaveRef.current;
      if (!pendingSave.current) return;
    }
    if (!pendingSave.current) return;
    savingRef.current = true;
    const task = (async () => {
      try {
        while (pendingSave.current) {
          const next = pendingSave.current;
          const idemKey =
            pendingIdemKey.current ??
            (typeof crypto !== "undefined" && crypto.randomUUID
              ? crypto.randomUUID()
              : `save-${Date.now()}-${Math.random().toString(36).slice(2)}`);
          pendingSave.current = null;
          pendingIdemKey.current = null;
          try {
            if (modeRef.current === "postgres") {
              const res = await fetch("/api/database", {
                method: "PUT",
                headers: {
                  "Content-Type": "application/json",
                  "Idempotency-Key": idemKey,
                },
                body: JSON.stringify({ db: next, rev: revRef.current }),
              });
              const payload = (await res.json().catch(() => null)) as
                | { rev?: number; conflict?: boolean; db?: Database; message?: string; error?: string }
                | null;
              if (res.status === 409 && payload?.conflict && payload.db && typeof payload.rev === "number") {
                backupRejectedEdit(next);
                revRef.current = payload.rev;
                lastSavedDbRef.current = payload.db;
                setDb(payload.db);
                setConflictNotice(
                  `${payload.message ?? "This tab held old data. The newest server data was loaded."} Your last change in this tab was not saved; a copy was kept in this browser.`,
                );
                pendingSave.current = null;
                pendingIdemKey.current = null;
                if (saveTimer.current) clearTimeout(saveTimer.current);
                return;
              }
              if (res.status === 401) {
                backupRejectedEdit(next);
                pendingSave.current = null;
                pendingIdemKey.current = null;
                if (saveTimer.current) clearTimeout(saveTimer.current);
                if (typeof window !== "undefined") {
                  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full reload clears stale client state on expired session
                  window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
                }
                return;
              }
              if (res.status >= 400 && res.status < 500) {
                backupRejectedEdit(next);
                if (lastSavedDbRef.current) setDb(lastSavedDbRef.current);
                setStorageError(payload?.error ?? `Save rejected (${res.status}). Your last change was reverted.`);
                pendingSave.current = null;
                pendingIdemKey.current = null;
                if (saveTimer.current) clearTimeout(saveTimer.current);
                return;
              }
              if (!res.ok) throw new Error(payload?.error ?? `Save failed (${res.status}).`);
              if (typeof payload?.rev === "number") revRef.current = payload.rev;
              lastSavedDbRef.current = next;
              setStorageError(null);
            } else {
              saveDatabase(next);
              lastSavedDbRef.current = next;
            }
          } catch (error) {
            setStorageError(error instanceof Error ? error.message : "Could not save to PostgreSQL.");
            if (modeRef.current !== "postgres") {
              saveDatabase(next);
            }
            if (!pendingSave.current) {
              pendingSave.current = next;
              pendingIdemKey.current = idemKey;
            }
            return;
          }
        }
      } finally {
        savingRef.current = false;
        inFlightSaveRef.current = null;
      }
    })();
    inFlightSaveRef.current = task;
    await task;
  }, []);

  const reloadFromServer = React.useCallback(async () => {
    if (modeRef.current !== "postgres") return;
    const res = await fetch("/api/database", { cache: "no-store" });
    const payload = (await res.json().catch(() => null)) as
      | {
          mode?: string;
          db?: Database;
          rev?: number;
          workspace?: { id: string; kind: Workspace; role: WorkspaceRole; name: string };
          error?: string;
        }
      | null;
    if (!res.ok || payload?.mode !== "postgres" || !payload.db) {
      throw new Error(payload?.error ?? "Could not reload workspace data.");
    }
    revRef.current = typeof payload.rev === "number" ? payload.rev : null;
    lastSavedDbRef.current = payload.db;
    setDb(payload.db);
    if (payload.workspace) {
      setActiveWorkspaceId(payload.workspace.id);
      setWorkspaceState(payload.workspace.kind);
      setWorkspaceRole(payload.workspace.role);
      setCurrentUser((u) => (u ? { ...u, role: payload.workspace!.role } : u));
    }
    setStorageError(null);
  }, []);

  const refreshWorkspaces = React.useCallback(async () => {
    if (modeRef.current !== "postgres") return;
    const res = await fetch("/api/workspaces", { cache: "no-store" });
    const payload = (await res.json().catch(() => null)) as
      | { ok?: boolean; workspaces?: WorkspaceInfo[] }
      | null;
    if (res.ok && payload?.workspaces) {
      setWorkspaces(payload.workspaces);
    }
  }, []);

  // Load the session first, then the active workspace data from the server.
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      const localDb = loadDatabase();
      try {
        const sessionRes = await fetch("/api/auth/session", { cache: "no-store" });
        const session = (await sessionRes.json().catch(() => null)) as
          | {
              enabled?: boolean;
              fieldEncryptionEnabled?: boolean;
              signedIn?: boolean;
              user?: AuthUser | null;
              workspaces?: WorkspaceInfo[];
            }
          | null;
        if (cancelled) return;
        setAuthEnabled(Boolean(session?.enabled));
        setFieldEncryptionEnabled(Boolean(session?.fieldEncryptionEnabled));
        if (session?.enabled && session.signedIn && session.user) {
          setCurrentUser(session.user);
          setWorkspaces(session.workspaces ?? []);
          const res = await fetch("/api/database", { cache: "no-store" });
          const payload = (await res.json().catch(() => null)) as
            | {
                mode?: string;
                db?: Database;
                rev?: number;
                workspace?: { id: string; kind: Workspace; role: WorkspaceRole; name: string };
                error?: string;
              }
            | null;
          if (cancelled) return;
          if (res.ok && payload?.mode === "postgres" && payload.db) {
            modeRef.current = "postgres";
            setStorageMode("postgres");
            revRef.current = typeof payload.rev === "number" ? payload.rev : null;
            lastSavedDbRef.current = payload.db;
            const kind = payload.workspace?.kind ?? "business";
            setActiveWorkspaceId(payload.workspace?.id ?? null);
            setWorkspaceState(kind);
            setWorkspaceRole(payload.workspace?.role ?? session.user.role ?? "viewer");
            setCurrentUser({ ...session.user, role: payload.workspace?.role ?? session.user.role });
            setDb(payload.db);
            setStorageError(null);
            // Ask the server to create due/overdue reminders. Safe to repeat:
            // duplicates are blocked per day. Only editors can trigger it.
            if (canEditRole(payload.workspace?.role ?? session.user.role)) {
              void fetch("/api/notifications/generate", { method: "POST" })
                .then((r) => (r.ok ? r.json() : null))
                .then((gen: { created?: number; rev?: number } | null) => {
                  if (cancelled || !gen) return;
                  if (typeof gen.rev === "number") revRef.current = gen.rev;
                  if (gen.created && gen.created > 0 && !savingRef.current && !pendingSave.current) {
                    void reloadFromServer().catch(() => {});
                  }
                })
                .catch(() => {});
            }
          } else if (res.status === 401) {
            if (typeof window !== "undefined") {
              // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full reload clears stale client state on expired session
              window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
            }
            return;
          } else {
            setStorageError(payload?.error ?? "Could not load your workspace data.");
            setDb(localDb);
          }
        } else {
          modeRef.current = "local";
          setStorageMode("local");
          lastSavedDbRef.current = localDb;
          setDb(localDb);
          const stored = window.localStorage.getItem(WORKSPACE_KEY);
          if (stored === "personal" || stored === "business") setWorkspaceState(stored);
        }
      } catch {
        if (!cancelled) {
          modeRef.current = "local";
          setStorageMode("local");
          lastSavedDbRef.current = localDb;
          setDb(localDb);
        }
      }
      if (!cancelled) setHydrated(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadFromServer]);

  const commit = React.useCallback((next: Database) => {
    if (modeRef.current === "postgres" && !canEditRole(roleRef.current)) {
      setStorageError("Your role in this workspace is read-only (viewer). Ask an owner or admin for edit access.");
      return;
    }
    setDb(next);
    setConflictNotice(null);
    pendingSave.current = next;
    pendingIdemKey.current = null;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { void flushSave(); }, 350);
  }, [flushSave]);

  // Flush a pending save when the page closes or hides. fetch() is stopped
  // on close, so this uses the keepalive option. The version check still
  // applies, so an old tab cannot overwrite newer server data on close.
  React.useEffect(() => {
    const sendNow = async () => {
      // Never race an active save in flight.
      if (savingRef.current) return;
      const next = pendingSave.current;
      if (!next) return;
      pendingSave.current = null;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (modeRef.current !== "postgres") { saveDatabase(next); return; }
      savingRef.current = true;
      try {
        const res = await fetch("/api/database", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ db: next, rev: revRef.current }),
          keepalive: true,
        });
        const payload = (await res.json().catch(() => null)) as { rev?: number } | null;
        if (res.ok && typeof payload?.rev === "number") {
          revRef.current = payload.rev;
          lastSavedDbRef.current = next;
        }
        if (!res.ok && res.status !== 409) throw new Error(`Save failed (${res.status}).`);
      } catch {
        saveDatabase(next);
      } finally {
        savingRef.current = false;
      }
    };
    const onPageHide = () => { void sendNow(); };
    const onVisibility = () => { if (document.visibilityState === "hidden") void sendNow(); };
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Check the server version while the tab is open. If another tab saved
  // newer data in the same workspace, refresh this tab before the user edits
  // stale data.
  React.useEffect(() => {
    let stopped = false;
    const check = async () => {
      if (modeRef.current !== "postgres") return;
      if (document.visibilityState === "hidden") return;
      if (savingRef.current || pendingSave.current) return;
      const seenRev = revRef.current;
      if (seenRev === null) return;
      try {
        const res = await fetch("/api/database?meta=1", { cache: "no-store" });
        if (!res.ok) return;
        const payload = (await res.json().catch(() => null)) as
          | { mode?: string; rev?: number | null }
          | null;
        if (stopped || payload?.mode !== "postgres" || typeof payload.rev !== "number") return;
        if (payload.rev <= seenRev) return;
        if (savingRef.current || pendingSave.current) {
          setConflictNotice(
            "Another tab saved newer data. Your pending change in this tab cannot be saved; a copy was kept in this browser.",
          );
          return;
        }
        const full = await fetch("/api/database", { cache: "no-store" });
        if (!full.ok) return;
        const data = (await full.json().catch(() => null)) as
          | { mode?: string; db?: Database; rev?: number }
          | null;
        if (stopped || data?.mode !== "postgres" || !data.db || typeof data.rev !== "number") return;
        if (savingRef.current || pendingSave.current) return;
        revRef.current = data.rev;
        lastSavedDbRef.current = data.db;
        setDb(data.db);
        setStorageError(null);
        setConflictNotice("Newer data was saved in another tab. This tab now shows the newest data.");
      } catch {
        // A failed check is harmless. The save check still protects the data.
      }
    };
    const onWake = () => {
      if (document.visibilityState === "visible") void check();
    };
    const timer = window.setInterval(() => { void check(); }, 60_000);
    window.addEventListener("focus", onWake);
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);

    // Real-time SSE listener: pushes remote workspace updates within ~4 seconds.
    let es: EventSource | null = null;
    if (storageMode === "postgres" && typeof EventSource !== "undefined") {
      try {
        es = new EventSource("/api/events");
        es.addEventListener("rev", (event) => {
          if (stopped || savingRef.current || pendingSave.current || modeRef.current !== "postgres") return;
          try {
            const payload = JSON.parse((event as MessageEvent<string>).data) as { rev?: number; workspaceId?: string };
            if (
              typeof payload.rev === "number" &&
              revRef.current !== null &&
              payload.rev !== revRef.current &&
              !conflictNoticeRef.current
            ) {
              void reloadFromServer().catch(() => {});
            }
          } catch {
            // Ignore malformed SSE frame.
          }
        });
      } catch {
        es = null;
      }
    }

    return () => {
      stopped = true;
      if (es) es.close();
      window.clearInterval(timer);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
    };
  }, [activeWorkspaceId, storageMode, reloadFromServer]);

  const dismissConflictNotice = React.useCallback(() => setConflictNotice(null), []);
  const dismissStorageError = React.useCallback(() => setStorageError(null), []);

  const switchToWorkspace = React.useCallback((workspaceId: string) => {
    if (modeRef.current !== "postgres") return;
    if (workspaceId === activeWorkspaceId) return;
    const target = workspaces.find((x) => x.id === workspaceId);
    setSwitchingWorkspace(true);
    void (async () => {
      try {
        pendingSave.current = null;
        pendingIdemKey.current = null;
        if (saveTimer.current) clearTimeout(saveTimer.current);
        const switchRes = await fetch("/api/auth/workspace", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceId }),
        });
        const switchPayload = (await switchRes.json().catch(() => null)) as
          | { workspaces?: WorkspaceInfo[]; error?: string }
          | null;
        if (!switchRes.ok) throw new Error(switchPayload?.error ?? "Could not switch workspace.");
        if (switchPayload?.workspaces) setWorkspaces(switchPayload.workspaces);
        const res = await fetch("/api/database", { cache: "no-store" });
        const payload = (await res.json().catch(() => null)) as
          | {
              db?: Database;
              rev?: number;
              workspace?: { id: string; kind: Workspace; role: WorkspaceRole };
              error?: string;
            }
          | null;
        if (!res.ok || !payload?.db) throw new Error(payload?.error ?? "Could not load the workspace.");
        revRef.current = typeof payload.rev === "number" ? payload.rev : null;
        lastSavedDbRef.current = payload.db;
        setDb(payload.db);
        setActiveWorkspaceId(payload.workspace?.id ?? workspaceId);
        const nextKind = payload.workspace?.kind ?? target?.kind ?? "business";
        setWorkspaceState(nextKind);
        const nextRole = payload.workspace?.role ?? target?.role ?? "viewer";
        setWorkspaceRole(nextRole);
        setCurrentUser((u) => (u ? { ...u, role: nextRole } : u));
        setStorageError(null);
        setConflictNotice(null);
        try {
          window.localStorage.setItem(WORKSPACE_KEY, nextKind);
        } catch {
          // Non-critical.
        }
      } catch (error) {
        setStorageError(error instanceof Error ? error.message : "Could not switch workspace.");
      } finally {
        setSwitchingWorkspace(false);
      }
    })();
  }, [activeWorkspaceId, workspaces]);

  const setWorkspace = React.useCallback((w: Workspace) => {
    if (modeRef.current === "postgres") {
      const target = workspaces.find((x) => x.kind === w);
      if (!target) {
        setStorageError(`Your account is not a member of a ${w} workspace.`);
        return;
      }
      if (target.id === activeWorkspaceId) return;
      switchToWorkspace(target.id);
      return;
    }
    setWorkspaceState(w);
    try {
      window.localStorage.setItem(WORKSPACE_KEY, w);
    } catch {
      // Non-critical.
    }
  }, [activeWorkspaceId, switchToWorkspace, workspaces]);

  const createCustomer = React.useCallback(
    (input: CustomerInput) => {
      const seq = (db.sequence.customer ?? 0) + 1;
      const customer: Customer = {
        ...input,
        id: `CUS-${String(seq).padStart(4, "0")}`,
        code: `CUS-${String(seq).padStart(4, "0")}`,
        registeredAt: todayISO(),
      };
      commit({
        ...db,
        customers: [...db.customers, customer],
        sequence: { ...db.sequence, customer: seq },
      });
      return customer;
    },
    [commit, db],
  );

  const updateCustomer = React.useCallback(
    (id: string, input: CustomerInput) => {
      commit({
        ...db,
        customers: db.customers.map((c) => (c.id === id ? { ...c, ...input } : c)),
      });
    },
    [commit, db],
  );

  const createEntry = React.useCallback(
    (input: EntryInput) => {
      const year = input.entryDate.slice(0, 4);
      const key = `entry${year}`;
      const seq = (db.sequence[key] ?? 0) + 1;
      const now = new Date().toISOString();
      const id = `LE-${year}-${String(seq).padStart(4, "0")}`;
      const entry: LedgerEntry = {
        id,
        customerId: input.customerId,
        type: input.type,
        entryDate: input.entryDate,
        principalPaise: input.principalPaise,
        rateBp: input.rateBp,
        rateBasis: input.rateBasis,
        interestMethod: input.interestMethod,
        durationDays: input.durationDays,
        dueDate: input.dueDate,
        graceDays: input.graceDays,
        additionalChargesPaise: input.additionalChargesPaise,
        notes: input.notes,
        status: input.status ?? "active",
        broker: input.broker,
        collateral: input.collateral,
        terms: {
          principalPaise: input.principalPaise,
          rateBp: input.rateBp,
          rateBasis: input.rateBasis,
          interestMethod: input.interestMethod,
          durationDays: input.durationDays,
          dueDate: input.dueDate,
          graceDays: input.graceDays,
          additionalChargesPaise: input.additionalChargesPaise,
          recordedAt: now,
        },
        history: [
          {
            id: `HIST-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            at: now,
            actor: actorNameRef.current,
            field: "Entry",
            from: "—",
            to: input.status === "draft" ? "Draft" : "Active",
            reason: "Ledger entry created.",
          },
        ],
        closures: [],
        reopenings: [],
        createdAt: now,
      };
      let next: Database = {
        ...db,
        entries: [entry, ...db.entries],
        sequence: { ...db.sequence, [key]: seq },
      };
      const customer = db.customers.find((c) => c.id === input.customerId);
      next = notify(next, {
        workspace: "business",
        kind: "system",
        title: `Entry ${id} created`,
        message: `${input.type === "secured" ? "Secured" : "Unsecured"} facility for ${customer?.fullName ?? "customer"}.`,
        href: `/ledger/${id}`,
      });
      commit(next);
      return entry;
    },
    [commit, db],
  );

  const updateEntryNotes = React.useCallback(
    (id: string, notes: string) => {
      const now = new Date();
      commit({
        ...db,
        entries: db.entries.map((e) =>
          e.id === id
            ? {
                ...e,
                notes,
                history: [
                  ...e.history,
                  {
                    id: `HIST-${now.getTime()}-${Math.random().toString(36).slice(2, 6)}`,
                    at: now.toISOString(),
                    actor: actorNameRef.current,
                    field: "Notes",
                    from: e.notes || "—",
                    to: notes || "—",
                    reason: "Notes updated.",
                  },
                ],
              }
            : e,
        ),
      });
    },
    [commit, db],
  );

  const transitionEntry = React.useCallback(
    (id: string, status: EntryStatus, opts: { reason: string; writeOffAmountPaise?: number }) => {
      const now = new Date().toISOString();
      const target = db.entries.find((e) => e.id === id);
      if (!target) return;
      const summary = summarizeEntry(target, db.payments, todayISO(), db.settings.overdueRateBp, db.settings.overdueRateBasis ?? "monthly");
      let updated: LedgerEntry = { ...target, status };
      if (status === "closed" || status === "settled") {
        updated.closures = [
          ...target.closures,
          {
            at: now,
            by: actorNameRef.current,
            reason: opts.reason,
            priorStatus: target.status,
            archivedInterestPaise: summary.interestOutstandingPaise,
            archivedPrincipalPaise: summary.outstandingPrincipalPaise,
          },
        ];
      }
      if (status === "reopened") {
        updated.reopenings = [
          ...target.reopenings,
          { at: now, by: actorNameRef.current, reason: opts.reason },
        ];
      }
      if (status === "written_off") {
        updated.writeOff = {
          date: now.slice(0, 10),
          amountPaise: opts.writeOffAmountPaise ?? summary.outstandingPrincipalPaise,
          reason: opts.reason,
        };
      }
      updated.history = [
        ...target.history,
        {
          id: `HIST-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          at: now,
          actor: actorNameRef.current,
          field: "Status",
          from: target.status,
          to: status,
          reason: opts.reason,
        },
      ];
      let next: Database = {
        ...db,
        entries: db.entries.map((e) => (e.id === id ? updated : e)),
      };
      next = notify(next, {
        workspace: "business",
        kind: status === "written_off" || status === "at_risk" ? "overdue" : "system",
        title: `${id} marked ${status.replaceAll("_", " ")}`,
        message: opts.reason,
        href: `/ledger/${id}`,
      });
      commit(next);
    },
    [commit, db],
  );

  const addPayment = React.useCallback(
    (input: PaymentInput) => {
      const entry = db.entries.find((e) => e.id === input.entryId);
      if (!entry) throw new Error("Ledger entry not found.");
      // Never reuse an ID or receipt number, even if seed data and the stored
      // sequence counter disagree.
      const year = input.date.slice(0, 4);
      const idPrefix = `PAY-${year}-`;
      const maxIdSeq = db.payments.reduce(
        (m, p) => (p.id.startsWith(idPrefix) ? Math.max(m, Number(p.id.slice(idPrefix.length)) || 0) : m),
        0,
      );
      const maxReceipt = db.payments.reduce(
        (m, p) => Math.max(m, Number(String(p.receiptNo).replace(/\D/g, "")) || 0),
        0,
      );
      const seq = Math.max(db.sequence.payment ?? 0, maxIdSeq, maxReceipt) + 1;
      const now = new Date().toISOString();
      const payment: Payment = {
        id: `PAY-${year}-${String(seq).padStart(4, "0")}`,
        receiptNo: `RCPT-${String(seq).padStart(4, "0")}`,
        customerId: entry.customerId,
        entryId: entry.id,
        date: input.date,
        amountPaise: input.amountPaise,
        method: input.method,
        kind: input.kind ?? "receipt",
        reference: input.reference,
        allocation: input.allocation,
        notes: input.notes,
        status: "posted",
        createdAt: now,
      };
      let next: Database = {
        ...db,
        payments: [payment, ...db.payments],
        sequence: { ...db.sequence, payment: seq },
      };
      const customer = db.customers.find((c) => c.id === entry.customerId);
      next = notify(next, {
        workspace: "business",
        kind: "payment",
        title: `${payment.kind === "adjustment" ? "Adjustment" : "Payment"} ${payment.receiptNo} posted`,
        message: `Received from ${customer?.fullName ?? "customer"} against ${entry.id}.`,
        href: `/ledger/${entry.id}`,
      });
      commit(next);
      return payment;
    },
    [commit, db],
  );

  const reversePayment = React.useCallback(
    (id: string, reason: string) => {
      const payment = db.payments.find((p) => p.id === id);
      if (!payment || payment.status === "reversed") return;
      const now = new Date().toISOString();
      let next: Database = {
        ...db,
        payments: db.payments.map((p) =>
          p.id === id
            ? { ...p, status: "reversed", reversal: { at: now, reason, by: actorNameRef.current } }
            : p,
        ),
      };
      next = notify(next, {
        workspace: "business",
        kind: "payment",
        title: `Payment ${payment.receiptNo} reversed`,
        message: reason,
        href: `/ledger/${payment.entryId}`,
      });
      commit(next);
    },
    [commit, db],
  );

  const addAsset = React.useCallback(
    (input: AssetInput) => {
      const seq = (db.sequence.asset ?? 0) + 1;
      const asset: Asset = {
        ...input,
        id: `AST-${String(seq).padStart(4, "0")}`,
        code: `AV-P-${String(seq).padStart(4, "0")}`,
        createdAt: new Date().toISOString(),
      };
      let next: Database = {
        ...db,
        assets: [asset, ...db.assets],
        sequence: { ...db.sequence, asset: seq },
      };
      next = notify(next, {
        workspace: "personal",
        kind: "system",
        title: `${asset.name} added to the vault`,
        message: `${asset.code} was recorded in the personal workspace.`,
        href: "/vault",
      });
      commit(next);
      return asset;
    },
    [commit, db],
  );

  const updateAsset = React.useCallback(
    (id: string, input: AssetInput) => {
      commit({
        ...db,
        assets: db.assets.map((a) => (a.id === id ? { ...a, ...input } : a)),
      });
    },
    [commit, db],
  );

  const sellAsset = React.useCallback(
    (id: string, proceedsPaise: number, saleDate: string, notes: string) => {
      commit({
        ...db,
        assets: db.assets.map((a) =>
          a.id === id ? { ...a, status: "sold", sale: { date: saleDate, proceedsPaise, notes } } : a,
        ),
      });
    },
    [commit, db],
  );

  const addAlert = React.useCallback(
    (input: Omit<PriceAlert, "id" | "createdAt">) => {
      const seq = (db.sequence.alert ?? 0) + 1;
      const alert: PriceAlert = {
        ...input,
        id: `ALR-${String(seq).padStart(4, "0")}`,
        createdAt: new Date().toISOString(),
      };
      commit({
        ...db,
        alerts: [alert, ...db.alerts],
        sequence: { ...db.sequence, alert: seq },
      });
    },
    [commit, db],
  );

  const toggleAlert = React.useCallback(
    (id: string) => {
      commit({
        ...db,
        alerts: db.alerts.map((a) => (a.id === id ? { ...a, active: !a.active } : a)),
      });
    },
    [commit, db],
  );

  const removeAlert = React.useCallback(
    (id: string) => {
      commit({ ...db, alerts: db.alerts.filter((a) => a.id !== id) });
    },
    [commit, db],
  );

  const updatePrices = React.useCallback(
    (prices: MarketPrice[]) => {
      commit({ ...db, prices });
    },
    [commit, db],
  );

  const markNotificationRead = React.useCallback(
    (id: string) => {
      commit({
        ...db,
        notifications: db.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
      });
    },
    [commit, db],
  );

  const markAllNotificationsRead = React.useCallback(
    (ws: Workspace) => {
      commit({
        ...db,
        notifications: db.notifications.map((n) => (n.workspace === ws ? { ...n, read: true } : n)),
      });
    },
    [commit, db],
  );

  const generateDocument = React.useCallback(
    (input: GenerateDocumentInput) => {
      const { document, nextSequence } = createDocumentRecord(db, input);
      commit({
        ...db,
        documents: [document, ...db.documents],
        sequence: { ...db.sequence, document: nextSequence },
      });
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      void flushSave();
      return document;
    },
    [commit, db, flushSave],
  );

  const updateSettings = React.useCallback(
    (settings: AppSettings) => {
      commit({ ...db, settings });
    },
    [commit, db],
  );

  const resetDemo = React.useCallback(() => {
    const applyReset = (fresh: Database) => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      pendingSave.current = null;
      pendingIdemKey.current = null;
      lastSavedDbRef.current = fresh;
      setDb(fresh);
      if (modeRef.current !== "postgres") saveDatabase(fresh);
      setWorkspaceState("business");
      try {
        window.localStorage.setItem(WORKSPACE_KEY, "business");
      } catch {
        // Non-critical.
      }
    };
    if (modeRef.current === "postgres") {
      void (async () => {
        try {
          const res = await fetch("/api/database?action=reset", { method: "POST" });
          const payload = (await res.json().catch(() => null)) as
            | { db?: Database; rev?: number; error?: string }
            | null;
          if (res.ok && payload?.db) {
            if (typeof payload.rev === "number") revRef.current = payload.rev;
            applyReset(payload.db);
          } else {
            setStorageError(payload?.error ?? "Could not reset the workspace data.");
          }
        } catch {
          setStorageError("Could not reach the server.");
        }
      })();
    } else {
      applyReset(resetDatabase());
    }
  }, []);

  const canEdit = storageMode === "local" ? true : canEditRole(workspaceRole);

    const value = React.useMemo<AppContextValue>(
    () => ({
      db,
      hydrated,
      storageMode,
      authEnabled,
      fieldEncryptionEnabled,
      currentUser,
      workspaces,
      activeWorkspaceId,
      workspaceRole,
      canEdit,
      switchingWorkspace,
      storageError,
      dismissStorageError,
      conflictNotice,
      dismissConflictNotice,
      workspace,
      setWorkspace,
      switchToWorkspace,
      refreshWorkspaces,
      reloadFromServer,
      flushSave,
      createCustomer,
      updateCustomer,
      createEntry,
      updateEntryNotes,
      transitionEntry,
      addPayment,
      reversePayment,
      addAsset,
      updateAsset,
      sellAsset,
      addAlert,
      toggleAlert,
      removeAlert,
      updatePrices,
      markNotificationRead,
      markAllNotificationsRead,
      generateDocument,
      updateSettings,
      resetDemo,
    }),
    [
      db,
      hydrated,
      storageMode,
      authEnabled,
      fieldEncryptionEnabled,
      currentUser,
      workspaces,
      activeWorkspaceId,
      workspaceRole,
      canEdit,
      switchingWorkspace,
      storageError,
      dismissStorageError,
      conflictNotice,
      dismissConflictNotice,
      workspace,
      setWorkspace,
      switchToWorkspace,
      refreshWorkspaces,
      reloadFromServer,
      flushSave,
      createCustomer,
      updateCustomer,
      createEntry,
      updateEntryNotes,
      transitionEntry,
      addPayment,
      reversePayment,
      addAsset,
      updateAsset,
      sellAsset,
      addAlert,
      toggleAlert,
      removeAlert,
      updatePrices,
      markNotificationRead,
      markAllNotificationsRead,
      generateDocument,
      updateSettings,
      resetDemo,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = React.useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}

export function deriveDueDate(entryDate: string, durationDays: number): string {
  return addDays(entryDate, durationDays);
}
