"use client";

/**
 * Mock data-access layer.
 *
 * The single seam where AssetVault currently stores data. It persists a
 * browser-local snapshot so the demo survives a refresh. It is NOT a database,
 * and no network request is made. A PostgreSQL-backed repository can replace
 * this module later without changing the domain services or UI.
 */

import { createSeedDatabase } from "@/services/mock-data";
import type { Database } from "@/types";

export const STORAGE_KEY = "assetvault.demo.db.v1";

export function loadDatabase(): Database {
  if (typeof window === "undefined") return createSeedDatabase();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createSeedDatabase();
    const parsed = JSON.parse(raw) as Database;
    if (!parsed || parsed.version !== 1) return createSeedDatabase();
    return parsed;
  } catch {
    return createSeedDatabase();
  }
}

export function saveDatabase(db: Database): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    // Storage can be unavailable or full. The in-memory session still works.
  }
}

export function resetDatabase(): Database {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(STORAGE_KEY);
  }
  return createSeedDatabase();
}

export const dataMode = {
  kind: "mock" as const,
  label: "Local demo data",
  description: "Records live in this browser. No server or database is connected.",
};
