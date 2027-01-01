/** Values shared by the browser and the server. Keep this file free of server imports. */

import type { Workspace, WorkspaceRole } from "@/types";

export const SESSION_COOKIE = "av_session";
export const SESSION_DAYS = 30;

export type { Workspace, WorkspaceRole };

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  /** Role in the active workspace. */
  role: WorkspaceRole;
  /** True for the shared password-free demo account. */
  isDemo?: boolean;
  /** Encrypted-at-rest profile avatar URL served through authenticated API. */
  avatarUrl?: string | null;
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  kind: Workspace;
  role: WorkspaceRole;
}

export const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "Owner",
  admin: "Admin",
  staff: "Staff",
  viewer: "Viewer",
};

export const ROLE_DESCRIPTIONS: Record<WorkspaceRole, string> = {
  owner: "Full control, including members, settings and reset.",
  admin: "Manage records, settings and non-owner members.",
  staff: "Create and update records. No settings or member access.",
  viewer: "Read-only access. Cannot change anything.",
};

export function normalizeRole(value: unknown): WorkspaceRole {
  return value === "owner" || value === "admin" || value === "staff" || value === "viewer" ? value : "staff";
}

export function canEditRole(role: WorkspaceRole): boolean {
  return role === "owner" || role === "admin" || role === "staff";
}

export function canManageMembersRole(role: WorkspaceRole): boolean {
  return role === "owner" || role === "admin";
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function validateName(value: string): string | null {
  const name = value.trim();
  if (name.length < 2) return "Enter your name (at least 2 characters).";
  if (name.length > 80) return "Name must be 80 characters or fewer.";
  return null;
}

export function validateEmail(value: string): string | null {
  const email = normalizeEmail(value);
  if (!email) return "Enter your email address.";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return "Enter a valid email address.";
  }
  return null;
}

export function validatePassword(value: string): string | null {
  if (value.length < 8) return "Password must have at least 8 characters.";
  if (value.length > 200) return "Password must be 200 characters or fewer.";
  if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) {
    return "Password must include at least one letter and one number.";
  }
  return null;
}
