/** Shared workspace identifiers. Safe to import on the server and in the browser. */

export const BUSINESS_WORKSPACE_ID = "ws-business";
export const LEGACY_PERSONAL_WORKSPACE_ID = "ws-legacy-personal";
export const DEMO_USER_ID = "demo-account";
export const DEMO_EMAIL = "demo@assetvault.app";
export const DEMO_NAME = "Demo Account";
export const DEMO_BUSINESS_WORKSPACE_ID = "ws-demo-business";
export const DEMO_PERSONAL_WORKSPACE_ID = "ws-demo-personal";

export function personalWorkspaceId(userId: string): string {
  return `ws-personal-${userId}`;
}
