/** Machine readable reasons. Messages may be reworded, codes stay stable. */
export type IuiErrorCode =
  | "invalid-argument"
  | "invalid-state"
  | "parse-failed"
  | "unsupported"
  | "aborted"
  | "timeout"
  | "cycle"
  | "failed";

export class IuiError extends Error {
  readonly code: IuiErrorCode;

  constructor(code: IuiErrorCode, message: string, options?: { cause?: unknown }) {
    super(`[impactful-ui] ${message}`, options);
    this.name = "IuiError";
    this.code = code;
  }
}

/** Throws an `IuiError` unless `condition` holds. */
export function iuiAssert(
  condition: unknown,
  message: string,
  code: IuiErrorCode = "invalid-argument",
): asserts condition {
  if (!condition) throw new IuiError(code, message);
}

export function iuiAssertFinite(value: number, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new IuiError("invalid-argument", `${label} must be a finite number, received ${String(value)}`);
  }
  return value;
}

/** Surfaces an error without interrupting the caller, so one bad callback cannot stop a frame. */
export function iuiReportError(error: unknown): void {
  const host = globalThis as { reportError?: (e: unknown) => void };
  if (typeof host.reportError === "function") {
    host.reportError(error);
    return;
  }
  setTimeout(() => {
    throw error;
  }, 0);
}
