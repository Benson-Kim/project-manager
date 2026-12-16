let registered = false;

/**
 * Graceful Node.js shutdown hook: closes the shared SQL Server connection pool
 * cleanly when the server receives SIGTERM or SIGINT.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs" || registered) return;
  registered = true;

  const { closePool } = await import("@/lib/db");
  const shutdown = () => {
    void closePool().catch(() => undefined);
  };

  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}
