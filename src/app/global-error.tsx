"use client";

import * as React from "react";

export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  React.useEffect(() => {
    console.error("[global-error]", error);
  }, [error]);

  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, padding: "2rem", background: "#f8fafc", color: "#0f172a" }}>
        <div style={{ maxWidth: 420, margin: "12vh auto", padding: "1.5rem", background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12, textAlign: "center" }}>
          <h1 style={{ fontSize: "1.1rem", margin: "0 0 0.5rem" }}>AssetVault ran into an error</h1>
          <p style={{ fontSize: "0.85rem", color: "#475569", margin: "0 0 1.25rem", lineHeight: 1.5 }}>
            Please retry loading the page. If the problem persists, check the server logs.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{ background: "#059669", color: "#fff", border: 0, borderRadius: 8, padding: "0.5rem 1rem", fontSize: "0.85rem", fontWeight: 500, cursor: "pointer" }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
