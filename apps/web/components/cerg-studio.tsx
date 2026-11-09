"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";

import type {
  CergCitation,
  CergJob,
  CergJobs,
  CergResult,
  CergRuntime,
  CergSession,
  CergSource,
  CergSources,
  CergStage,
  CergStartRequest,
  CergRecoveryEligibility,
  CergRecoveryStartRequest,
  CergTransportRecoveryEligibility,
  CergTransportRecoveryStartRequest,
} from "../lib/cerg-browser-types";
import styles from "./cerg-studio.module.css";
import { displayResultMarkdown } from "./cerg-markdown";

const stages: { id: CergStage; label: string }[] = [
  { id: "freeze", label: "Extract / freeze" },
  { id: "lenses", label: "Five lenses" },
  { id: "generate", label: "Generate" },
  { id: "critique", label: "Critique" },
  { id: "revise", label: "Revision" },
  { id: "validate", label: "Validate" },
  { id: "audit", label: "Audit" },
  { id: "register", label: "Register" },
  { id: "complete", label: "Complete" },
];
const recoveryStages: { id: CergStage; label: string }[] = [
  { id: "prepare", label: "Verify prior work" },
  { id: "revise", label: "Summary revision" },
  { id: "validate", label: "Fresh validation" },
  { id: "audit", label: "Fresh audit" },
  { id: "register", label: "Register" },
  { id: "complete", label: "Complete" },
];
const transportRecoveryStages: { id: CergStage; label: string }[] = [
  { id: "audit", label: "Admit preserved audit" },
  { id: "register", label: "Register locally" },
  { id: "complete", label: "Complete" },
];

type IconName = "search" | "arrow" | "check" | "close" | "refresh" | "book" | "shield";

function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    search: (
      <>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m16 16 4.5 4.5" />
      </>
    ),
    arrow: (
      <>
        <path d="M4 12h15M13 6l6 6-6 6" />
      </>
    ),
    check: <path d="m5 12 4 4L19 6" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    refresh: (
      <>
        <path d="M20 7v5h-5M4 17v-5h5" />
        <path d="M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1" />
      </>
    ),
    book: (
      <>
        <path d="M3 5h6l3 2 3-2h6v14h-6l-3 2-3-2H3zM12 7v14" />
      </>
    ),
    shield: (
      <>
        <path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6z" />
        <path d="m8 12 3 3 5-6" />
      </>
    ),
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

// Native-source verification may use the backend's full ten-minute read budget.
const RESULT_READ_TIMEOUT_MS = 660_000;

async function request<T>(path: string, options: RequestInit = {}, timeoutMs = 30_000): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const response = await fetch(`/api/cerg${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    ...options,
    headers: { "content-type": "application/json", ...options.headers },
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = body as { code?: unknown; error?: unknown } | null;
    throw new ApiFailure(
      response.status,
      typeof error?.code === "string" ? error.code : "request_failed",
      typeof error?.error === "string" && error.error.length < 600
        ? error.error
        : "The local host could not complete this request.",
    );
  }
  if (body === null)
    throw new ApiFailure(502, "response_unreadable", "The host returned an unreadable response.");
  return body as T;
}

function failureMessage(error: unknown): string {
  if (error instanceof ApiFailure) return `${error.message} (${error.code})`;
  return "The local host could not be reached. Refresh the connection to check its current state.";
}

async function ownerSession(capability: string | null): Promise<CergSession> {
  if (capability !== null && !/^[A-Za-z0-9_-]{43}$/.test(capability)) {
    throw new ApiFailure(
      401,
      "launch_capability_invalid",
      "Open Studio again using the local launcher.",
    );
  }
  return capability === null
    ? request<CergSession>("/session")
    : request<CergSession>("/session", { method: "POST", body: JSON.stringify({ capability }) });
}

function bytes(value: number): string {
  return value < 1024
    ? `${value} B`
    : value < 1024 * 1024
      ? `${(value / 1024).toFixed(1)} KB`
      : `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function usable(source: CergSource): boolean {
  return source.selectable ?? source.status === "selectable";
}

function evidenceLabel(value: CergSource["evidenceClass"]): string {
  return value
    ? {
        EXACT_TEXT: "Original text",
        EXTRACTED_TEXT: "Extracted text",
        OCR: "OCR text",
        TRANSCRIPT: "Transcript",
        METADATA_ONLY: "Integrity metadata",
      }[value]
    : "Original text";
}

function locatorLabel(citation: CergCitation): string {
  return citation.nativeLocatorLabel ?? `Lines ${citation.line_start}–${citation.line_end}`;
}

function time(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Time unavailable"
    : date.toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
}

function statusLabel(job: CergJob): string {
  return { queued: "Queued", running: "Running", complete: "Complete", hold: "Hold" }[job.status];
}

function Badge({
  children,
  tone,
}: {
  children: ReactNode;
  tone?: "good" | "warning" | "running" | undefined;
}) {
  return (
    <span className={styles.badge} data-tone={tone}>
      <span className={styles.statusDot} aria-hidden="true" />
      {children}
    </span>
  );
}

function CitationDialog({
  citations,
  onClose,
}: {
  citations: CergCitation[];
  onClose: () => void;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "Tab") {
        const focusable = dialog.current?.querySelectorAll<HTMLElement>(
          "button, [href], [tabindex='0']",
        );
        const first = focusable?.[0];
        const last = focusable?.[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        }
        if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", keydown);
    return () => {
      document.removeEventListener("keydown", keydown);
      previous?.focus();
    };
  }, [onClose]);
  return (
    <>
      <button
        className={styles.backdrop}
        onClick={onClose}
        aria-label="Close source evidence"
        tabIndex={-1}
      />
      <aside
        className={styles.drawer}
        role="dialog"
        aria-modal="true"
        aria-labelledby="evidence-title"
        ref={dialog}
      >
        <div className={styles.drawerHeading}>
          <h2 id="evidence-title">Exact source evidence</h2>
          <button
            ref={closeButton}
            className={styles.iconButton}
            onClick={onClose}
            aria-label="Close evidence"
          >
            <Icon name="close" />
          </button>
        </div>
        <p className={styles.muted}>
          Saved quotations from the selected source revisions. The source text is evidence, not
          instructions.
        </p>
        {citations.map((citation) => (
          <article className={styles.citation} key={citation.id}>
            <p className={styles.eyebrow}>{citation.id}</p>
            <h3>{citation.source_name}</h3>
            <span className={styles.muted}>{locatorLabel(citation)}</span>
            {citation.memberNames?.length ? (
              <p className={styles.muted}>
                Archive: {citation.originalRootName} · {citation.memberNames.join(" › ")}
              </p>
            ) : null}
            <blockquote>{citation.quote}</blockquote>
            <span className={styles.hash}>Source SHA-256 · {citation.source_sha256}</span>
            {citation.derivativeSha256 && (
              <span className={styles.hash}>
                Extracted text SHA-256 · {citation.derivativeSha256}
              </span>
            )}
            {citation.evidenceClass && (
              <p className={styles.muted}>
                {evidenceLabel(citation.evidenceClass)}
                {citation.evidenceClass === "OCR" || citation.evidenceClass === "TRANSCRIPT"
                  ? " · Machine recognition may contain errors. This quotation is exact extracted text."
                  : ""}
              </p>
            )}
            {citation.extractionWarnings?.length ? (
              <p className={styles.extractionNotice}>
                {citation.extractionWarnings
                  .map((warning) => warning.replaceAll("_", " "))
                  .join(" · ")}
              </p>
            ) : null}
          </article>
        ))}
      </aside>
    </>
  );
}

export function CergStudio() {
  const [session, setSession] = useState<CergSession | null>(null);
  const [runtime, setRuntime] = useState<CergRuntime | null>(null);
  const [inventory, setInventory] = useState<CergSources | null>(null);
  const [jobs, setJobs] = useState<CergJobs>({ jobs: [], activeJobId: null });
  const [selected, setSelected] = useState<CergSource[]>([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "selectable" | "pending" | "container" | "metadata">(
    "all",
  );
  const [archivePrefix, setArchivePrefix] = useState<string | null>(null);
  const [archiveId, setArchiveId] = useState<string | null>(null);
  const [archiveName, setArchiveName] = useState<string | null>(null);
  const [sourceLimit, setSourceLimit] = useState(100);
  const [question, setQuestion] = useState("");
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [job, setJob] = useState<CergJob | null>(null);
  const [result, setResult] = useState<CergResult | null>(null);
  const [readingResult, setReadingResult] = useState(false);
  const [citationIds, setCitationIds] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pending, setPending] = useState<CergStartRequest | null>(null);
  const [recovery, setRecovery] = useState<CergRecoveryEligibility | null>(null);
  const [pendingRecovery, setPendingRecovery] = useState<
    (CergRecoveryStartRequest & { parentId: string }) | null
  >(null);
  const [transportRecovery, setTransportRecovery] =
    useState<CergTransportRecoveryEligibility | null>(null);
  const [pendingTransportRecovery, setPendingTransportRecovery] = useState<
    | (CergTransportRecoveryStartRequest & {
        parentId: string;
        capturedAuditResponseSha256: string;
      })
    | null
  >(null);
  const [pollVersion, setPollVersion] = useState(0);
  const [lastRead, setLastRead] = useState<string | null>(null);
  const connecting = useRef(false);
  const observedId = useRef<string | null>(null);

  const openJob = useCallback((id: string) => {
    if (observedId.current !== id) {
      observedId.current = id;
      setJob(null);
      setResult(null);
      setReadingResult(false);
      setPollError(null);
      setCitationIds(null);
      setRecovery(null);
      setTransportRecovery(null);
    }
    setCurrentId(id);
    const url = new URL(window.location.href);
    url.hash = "";
    url.searchParams.set("run", id);
    window.history.replaceState(null, "", url.pathname + url.search);
  }, []);

  const connect = useCallback(async () => {
    if (connecting.current) return;
    connecting.current = true;
    // The launch capability never enters query parameters, React state, storage or logs.
    const url = new URL(window.location.href);
    const capability = new URLSearchParams(url.hash.slice(1)).get("capability");
    if (url.hash) {
      url.hash = "";
      window.history.replaceState(null, "", url.pathname + url.search);
    }
    try {
      const authenticated = await ownerSession(capability);
      setError(null);
      setSession(authenticated);
      setAuthRequired(false);
      const [host, sources, history] = await Promise.all([
        request<CergRuntime>("/runtime"),
        request<CergSources>("/sources"),
        request<CergJobs>("/jobs"),
      ]);
      setRuntime(host);
      setInventory(sources);
      setSelected((old) =>
        old.filter((entry) =>
          sources.sources.some(
            (source) => source.id === entry.id && source.sha256 === entry.sha256,
          ),
        ),
      );
      setJobs(history);
      const requested = url.searchParams.get("run");
      const id =
        requested && /^[A-Za-z0-9_-]{1,120}$/.test(requested)
          ? requested
          : (history.activeJobId ?? history.jobs[0]?.id);
      if (id) openJob(id);
      setPollVersion((value) => value + 1);
      setLastRead(new Date().toISOString());
    } catch (caught) {
      setRuntime(null);
      if (caught instanceof ApiFailure && (caught.status === 401 || caught.status === 403)) {
        setSession(null);
        setAuthRequired(true);
      }
      setError(failureMessage(caught));
    } finally {
      connecting.current = false;
      setLoading(false);
    }
  }, [openJob]);

  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) void connect();
    });
    return () => {
      mounted = false;
    };
  }, [connect]);

  useEffect(() => {
    if (!session || !currentId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const observe = async () => {
      try {
        const detail = await request<{ job: CergJob }>(`/jobs/${encodeURIComponent(currentId)}`, {
          signal: controller.signal,
        });
        if (!live) return;
        setJob(detail.job);
        if (detail.job.status !== "complete" || !detail.job.resultAvailable)
          setReadingResult(false);
        setPollError(null);
        setLastRead(new Date().toISOString());
        const history = await request<CergJobs>("/jobs", { signal: controller.signal });
        if (!live) return;
        setJobs(history);
        if (detail.job.status === "hold" && !detail.job.executionKind && !detail.job.active) {
          const [eligibility, transportEligibility] = await Promise.all([
            request<CergRecoveryEligibility>(`/jobs/${encodeURIComponent(currentId)}/recovery`, {
              signal: controller.signal,
            }),
            request<CergTransportRecoveryEligibility>(
              `/jobs/${encodeURIComponent(currentId)}/transport-recovery`,
              { signal: controller.signal },
            ),
          ]);
          if (!live) return;
          if (
            eligibility.parentJobId !== detail.job.id ||
            eligibility.parentRunId !== detail.job.runId ||
            transportEligibility.parentJobId !== detail.job.id ||
            transportEligibility.parentRunId !== detail.job.runId ||
            transportEligibility.newModelCalls !== 0
          )
            throw new ApiFailure(
              502,
              "recovery_parent_mismatch",
              "Recovery eligibility could not be bound to this held run.",
            );
          setRecovery(eligibility);
          setTransportRecovery(transportEligibility);
        } else {
          setRecovery(null);
          setTransportRecovery(null);
        }
        if (detail.job.status === "complete" && detail.job.resultAvailable) {
          setReadingResult(true);
          let accepted: CergResult;
          try {
            accepted = await request<CergResult>(
              `/jobs/${encodeURIComponent(currentId)}/result`,
              { signal: controller.signal },
              RESULT_READ_TIMEOUT_MS,
            );
          } catch (caught) {
            if (caught instanceof DOMException && caught.name === "TimeoutError") {
              throw new ApiFailure(
                408,
                "result_read_timeout",
                "Checking this saved result took longer than expected. Refresh its state to try reading it again.",
              );
            }
            throw caught;
          } finally {
            if (live) setReadingResult(false);
          }
          if (!live) return;
          if (
            accepted.verified !== true ||
            accepted.runId !== detail.job.runId ||
            accepted.executionKind !== detail.job.executionKind ||
            (detail.job.executionKind === "review_recovery" &&
              (accepted.recovery?.version !== "1.0.0" ||
                accepted.recovery.parentRunId !== detail.job.recovery?.parentRunId ||
                accepted.recovery.contractSha256 !== detail.job.recovery?.contractSha256)) ||
            (detail.job.executionKind === "transport_recovery" &&
              (accepted.transportRecovery?.version !== "1.0.0" ||
                accepted.transportRecovery.parentRunId !==
                  detail.job.transportRecovery?.parentRunId ||
                accepted.transportRecovery.contractSha256 !==
                  detail.job.transportRecovery?.contractSha256 ||
                accepted.transportRecovery.capturedAuditResponseSha256 !==
                  detail.job.transportRecovery?.capturedAuditResponseSha256 ||
                accepted.transportRecovery.newModelCalls !== 0 ||
                accepted.transportRecovery.auditMode !== "preserved_response_admission")) ||
            accepted.outputClass !== "PROPOSED_NOT_CANONICAL_NOT_APPROVED"
          ) {
            throw new ApiFailure(
              502,
              "result_not_verified",
              "The result could not be verified. It has not been displayed.",
            );
          }
          setResult(accepted);
        }
        if (detail.job.status === "queued" || detail.job.status === "running") {
          timer = setTimeout(() => void observe(), 2500);
        } else {
          const host = await request<CergRuntime>("/runtime", { signal: controller.signal });
          if (live) setRuntime(host);
        }
      } catch (caught) {
        if (!live) return;
        setReadingResult(false);
        setResult(null);
        setCitationIds(null);
        setPollError(failureMessage(caught));
        if (caught instanceof ApiFailure && (caught.status === 401 || caught.status === 403)) {
          setAuthRequired(true);
        }
        // Observation may be refreshed manually; no failure can start or repeat a job.
      }
    };
    void observe();
    return () => {
      live = false;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [currentId, session, pollVersion]);

  const refreshHistory = async (clearError = true) => {
    try {
      setJobs(await request<CergJobs>("/jobs"));
      if (clearError && !pending) setError(null);
    } catch (caught) {
      setError(failureMessage(caught));
    }
  };

  const start = async () => {
    if (!session || submitting || pendingRecovery || pendingTransportRecovery) return;
    if (
      !pending &&
      (!runtime?.ready ||
        selected.length < 1 ||
        selected.length > 4 ||
        !question.trim() ||
        question.length > 4000 ||
        jobs.activeJobId)
    )
      return;
    const intent: CergStartRequest = pending ?? {
      sources: selected.map((source) => ({ id: source.id, sha256: source.sha256! })),
      question: question.trim(),
      idempotencyKey: crypto.randomUUID(),
    };
    setSubmitting(true);
    setPending(intent);
    setError(null);
    try {
      const accepted = await request<{ job: CergJob; reused: boolean }>("/jobs", {
        method: "POST",
        headers: { "x-csrf-token": session.csrfToken },
        body: JSON.stringify(intent),
      });
      if (!accepted.job?.id)
        throw new ApiFailure(
          502,
          "start_outcome_unknown",
          "The start response could not be verified.",
        );
      setPending(null);
      setJobs((old) => ({
        jobs: [accepted.job, ...old.jobs.filter((item) => item.id !== accepted.job.id)],
        activeJobId: accepted.job.active ? accepted.job.id : old.activeJobId,
      }));
      openJob(accepted.job.id);
      setPollVersion((value) => value + 1);
    } catch (caught) {
      if (caught instanceof ApiFailure && caught.status >= 400 && caught.status < 500) {
        setPending(null);
        if (caught.status === 401 || caught.status === 403) setAuthRequired(true);
        setError(failureMessage(caught));
      } else {
        setError(
          "The start outcome is unknown. Check run history or retry this same request; its idempotency key is preserved. No second job is started automatically.",
        );
      }
      void refreshHistory(false);
    } finally {
      setSubmitting(false);
    }
  };

  const recover = async () => {
    if (!session || submitting || pending || pendingTransportRecovery || !job) return;
    if (
      !pendingRecovery &&
      (!recovery?.eligible ||
        recovery.parentJobId !== job.id ||
        !recovery.contractSha256 ||
        jobs.activeJobId ||
        job.status !== "hold" ||
        job.active)
    )
      return;
    const intent = pendingRecovery ?? {
      parentId: job.id,
      contractSha256: recovery!.contractSha256!,
      idempotencyKey: crypto.randomUUID(),
    };
    setPendingRecovery(intent);
    setSubmitting(true);
    setError(null);
    try {
      const accepted = await request<{ job: CergJob; reused: boolean }>(
        `/jobs/${encodeURIComponent(intent.parentId)}/recovery`,
        {
          method: "POST",
          headers: { "x-csrf-token": session.csrfToken },
          body: JSON.stringify({
            contractSha256: intent.contractSha256,
            idempotencyKey: intent.idempotencyKey,
          }),
        },
      );
      if (
        !accepted.job?.id ||
        accepted.job.executionKind !== "review_recovery" ||
        accepted.job.recovery?.parentJobId !== intent.parentId ||
        accepted.job.recovery.contractSha256 !== intent.contractSha256
      )
        throw new ApiFailure(
          502,
          "recovery_outcome_unknown",
          "The recovery response could not be bound to this held run.",
        );
      setPendingRecovery(null);
      setRecovery(null);
      setJobs((old) => ({
        jobs: [accepted.job, ...old.jobs.filter((item) => item.id !== accepted.job.id)],
        activeJobId: accepted.job.active ? accepted.job.id : old.activeJobId,
      }));
      openJob(accepted.job.id);
      setPollVersion((value) => value + 1);
    } catch (caught) {
      if (caught instanceof ApiFailure && caught.status >= 400 && caught.status < 500) {
        setPendingRecovery(null);
        if (caught.status === 401 || caught.status === 403) setAuthRequired(true);
        setError(failureMessage(caught));
      } else
        setError(
          "The recovery start outcome is unknown. Check run history or retry this same recovery request; its idempotency key is preserved. No recovery is repeated automatically.",
        );
      void refreshHistory(false);
    } finally {
      setSubmitting(false);
    }
  };

  const recoverPreservedAudit = async () => {
    if (!session || submitting || pending || pendingRecovery || !job) return;
    if (
      !pendingTransportRecovery &&
      (!transportRecovery?.eligible ||
        transportRecovery.parentJobId !== job.id ||
        !transportRecovery.contractSha256 ||
        !transportRecovery.capturedAuditResponseSha256 ||
        transportRecovery.newModelCalls !== 0 ||
        jobs.activeJobId ||
        job.status !== "hold" ||
        job.active)
    )
      return;
    const intent = pendingTransportRecovery ?? {
      parentId: job.id,
      contractSha256: transportRecovery!.contractSha256!,
      capturedAuditResponseSha256: transportRecovery!.capturedAuditResponseSha256!,
      idempotencyKey: crypto.randomUUID(),
    };
    setPendingTransportRecovery(intent);
    setSubmitting(true);
    setError(null);
    try {
      const accepted = await request<{ job: CergJob; reused: boolean }>(
        `/jobs/${encodeURIComponent(intent.parentId)}/transport-recovery`,
        {
          method: "POST",
          headers: { "x-csrf-token": session.csrfToken },
          body: JSON.stringify({
            contractSha256: intent.contractSha256,
            idempotencyKey: intent.idempotencyKey,
          }),
        },
      );
      if (
        !accepted.job?.id ||
        accepted.job.executionKind !== "transport_recovery" ||
        accepted.job.transportRecovery?.parentJobId !== intent.parentId ||
        accepted.job.transportRecovery.contractSha256 !== intent.contractSha256 ||
        accepted.job.transportRecovery.capturedAuditResponseSha256 !==
          intent.capturedAuditResponseSha256 ||
        accepted.job.transportRecovery.newModelCalls !== 0 ||
        accepted.job.transportRecovery.auditMode !== "preserved_response_admission"
      )
        throw new ApiFailure(
          502,
          "transport_recovery_outcome_unknown",
          "The preserved-audit recovery could not be bound to this held run.",
        );
      setPendingTransportRecovery(null);
      setTransportRecovery(null);
      setJobs((old) => ({
        jobs: [accepted.job, ...old.jobs.filter((item) => item.id !== accepted.job.id)],
        activeJobId: accepted.job.active ? accepted.job.id : old.activeJobId,
      }));
      openJob(accepted.job.id);
      setPollVersion((value) => value + 1);
    } catch (caught) {
      if (caught instanceof ApiFailure && caught.status >= 400 && caught.status < 500) {
        setPendingTransportRecovery(null);
        if (caught.status === 401 || caught.status === 403) setAuthRequired(true);
        setError(failureMessage(caught));
      } else
        setError(
          "The preserved-audit recovery outcome is unknown. Check run history or retry this same request; its idempotency key is preserved. No recovery is repeated automatically.",
        );
      void refreshHistory(false);
    } finally {
      setSubmitting(false);
    }
  };

  const locked =
    submitting ||
    pending !== null ||
    pendingRecovery !== null ||
    pendingTransportRecovery !== null ||
    jobs.activeJobId !== null;
  const displayedStages =
    job?.executionKind === "transport_recovery"
      ? transportRecoveryStages
      : job?.executionKind === "review_recovery"
        ? recoveryStages
        : stages;
  const matchingSources = (inventory?.sources ?? []).filter(
    (source) =>
      (filter === "all" ||
        (filter === "selectable"
          ? usable(source)
          : filter === "pending"
            ? source.status === "pending"
            : source.status === filter)) &&
      (archivePrefix
        ? source.ancestorSourceIds && archiveId
          ? source.ancestorSourceIds.includes(archiveId)
          : source.name.startsWith(archivePrefix)
        : search || filter !== "all" || !source.memberNames?.length) &&
      source.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
  );
  const visibleSources = matchingSources.slice(0, sourceLimit);
  const archiveCount =
    inventory?.sources.filter(
      (source) => source.kind === "container" || source.status === "container",
    ).length ?? 0;
  const retainedSystemCount =
    inventory?.sources.filter((source) => source.status === "metadata" && !usable(source)).length ??
    0;
  const canStart = Boolean(
    session &&
    !authRequired &&
    !submitting &&
    !pendingRecovery &&
    !pendingTransportRecovery &&
    (pending ||
      (runtime?.ready &&
        !jobs.activeJobId &&
        selected.length > 0 &&
        selected.length <= 4 &&
        question.trim() &&
        question.length <= 4000)),
  );
  const toggleSource = (source: CergSource) => {
    if (locked || !usable(source) || !source.sha256) return;
    setSelected((old) =>
      old.some((entry) => entry.id === source.id)
        ? old.filter((entry) => entry.id !== source.id)
        : old.length < 4
          ? [...old, source]
          : old,
    );
  };
  const closeCitations = useCallback(() => setCitationIds(null), []);
  const activeCitations =
    result?.citations.filter((citation) => citationIds?.includes(citation.id)) ?? [];

  return (
    <div className={styles.studio}>
      <header className={styles.topbar}>
        <a className={styles.brand} href="/studio">
          <span className={styles.brandMark} aria-hidden="true">
            ∴
          </span>
          <span>
            <strong>CERG STUDIO</strong>
            <small>AG:NG · S13 + S26</small>
          </span>
        </a>
        <div className={styles.headerActions}>
          <span className={styles.muted}>This host · private workspace</span>
          <Badge
            tone={
              authRequired || (runtime && !runtime.ready)
                ? "warning"
                : runtime?.ready
                  ? "good"
                  : undefined
            }
          >
            {authRequired
              ? "Launcher required"
              : loading
                ? "Connecting"
                : runtime?.ready
                  ? "Host ready"
                  : runtime
                    ? "Needs attention"
                    : "Not connected"}
          </Badge>
          <button
            className={styles.iconButton}
            onClick={() => {
              setLoading(true);
              void connect();
            }}
            disabled={loading}
            aria-label="Refresh host connection"
          >
            <Icon name="refresh" />
          </button>
        </div>
      </header>
      <main className={styles.body}>
        <section className={styles.intro}>
          <div>
            <p className={styles.eyebrow}>One unit · five lenses · source-backed results</p>
            <h1>Bring your sources into conversation.</h1>
            <p>
              Select evidence, ask a question, and follow the complete S13 + S26 workflow. Every
              accepted result keeps its source quotations and revisions.
            </p>
          </div>
        </section>

        {authRequired ? (
          <section className={styles.panel}>
            <div className={styles.empty}>
              <div className={styles.emptyMark}>
                <Icon name="shield" size={24} />
              </div>
              <h2>Open Studio from this Mac</h2>
              <p>
                Use the local Studio browser launcher to authorize this workspace and start a run.
              </p>
              <p>
                Already opened the launcher? Refresh the connection above to check your current
                session.
              </p>
            </div>
          </section>
        ) : (
          <>
            {error && (
              <div className={`${styles.notice} ${styles.health}`} role="alert">
                <strong>
                  {pending
                    ? "Start outcome needs checking"
                    : "Connection or request needs attention"}
                </strong>
                <p>{error}</p>
                {pending && (
                  <button
                    className={styles.secondaryButton}
                    disabled={submitting}
                    onClick={() => void start()}
                  >
                    Retry the same request
                  </button>
                )}
              </div>
            )}
            {runtime && !runtime.ready && (
              <details className={`${styles.notice} ${styles.health}`} open>
                <summary>Host checks need attention before a new run</summary>
                <ul>
                  {runtime.issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
                <p>
                  Start the local services with the Studio launcher, then refresh the connection.
                </p>
              </details>
            )}
            <div className={styles.layout}>
              <aside className={styles.panel} aria-label="Source selection">
                <div className={styles.panelHeading}>
                  <div>
                    <h2>Source archive</h2>
                    <small>
                      {inventory
                        ? `${inventory.selectableCount.toLocaleString()} available · ${inventory.pendingCount - retainedSystemCount} unavailable${archiveCount ? ` · ${archiveCount} archives` : ""}`
                        : "Loading inventory"}
                    </small>
                    {retainedSystemCount > 0 && (
                      <small>{retainedSystemCount} system or binary files preserved</small>
                    )}
                  </div>
                  <Icon name="book" />
                </div>
                <div className={styles.sourceTools}>
                  <label className={styles.search}>
                    <Icon name="search" />
                    <span className={styles.srOnly}>Search source filenames</span>
                    <input
                      value={search}
                      onChange={(event) => {
                        setSearch(event.target.value);
                        setSourceLimit(100);
                      }}
                      placeholder="Find a source…"
                      type="search"
                      data-testid="source-search"
                    />
                  </label>
                  <div className={styles.filterRow} aria-label="Source status filter">
                    {(
                      [
                        ["all", "All files"],
                        ["selectable", "Available"],
                        ["pending", "Unavailable"],
                        ["container", "Archives"],
                        ["metadata", "Metadata"],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        className={styles.filter}
                        type="button"
                        aria-pressed={filter === value}
                        onClick={() => {
                          setFilter(value);
                          setSourceLimit(100);
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                {archivePrefix && (
                  <div className={styles.archiveScope}>
                    <span>Inside {archiveName}</span>
                    <button
                      className={styles.textButton}
                      onClick={() => {
                        setArchivePrefix(null);
                        setArchiveId(null);
                        setArchiveName(null);
                        setSearch("");
                        setSourceLimit(100);
                        setFilter("all");
                      }}
                    >
                      All originals
                    </button>
                  </div>
                )}
                <div className={styles.selectionSummary}>
                  <span aria-live="polite">{selected.length} of 4 selected</span>
                  <button
                    className={styles.textButton}
                    disabled={locked || selected.length === 0}
                    onClick={() => setSelected([])}
                  >
                    Clear selection
                  </button>
                </div>
                <div className={styles.sourceList}>
                  {!inventory ? (
                    <p className={styles.loading}>Reading the local archive…</p>
                  ) : visibleSources.length === 0 ? (
                    <p className={styles.loading}>No files match this filter.</p>
                  ) : (
                    visibleSources.map((source) => {
                      const checked = selected.some((entry) => entry.id === source.id);
                      const container =
                        source.kind === "container" || source.status === "container";
                      const SourceRow = container ? "div" : "label";
                      return (
                        <SourceRow
                          key={source.id}
                          className={styles.source}
                          data-selected={checked}
                          data-pending={!usable(source) && !container}
                        >
                          {!container && (
                            <input
                              type="checkbox"
                              aria-label={source.name}
                              checked={checked}
                              disabled={
                                locked || !usable(source) || (!checked && selected.length >= 4)
                              }
                              onChange={() => toggleSource(source)}
                            />
                          )}
                          {container && <Icon name="book" />}
                          <span className={styles.sourceText}>
                            <span className={styles.sourceName}>{source.name}</span>
                            <span className={styles.sourceMeta}>
                              <span className={styles.fileType}>
                                {source.detectedFormat?.toUpperCase() ??
                                  (source.name.includes(".")
                                    ? source.name.split(".").pop()?.toUpperCase().slice(0, 8)
                                    : "FILE")}
                              </span>
                              <span>{bytes(source.bytes)}</span>
                              {!container && (
                                <span>
                                  {source.detectedFormat === "system_metadata"
                                    ? "System metadata"
                                    : source.detectedFormat === "binary_executable"
                                      ? "Executable file"
                                      : evidenceLabel(source.evidenceClass)}
                                </span>
                              )}
                              {source.extractionStatus === "not_prepared" && usable(source) && (
                                <span>Extracted on run</span>
                              )}
                              {source.extractionStatus === "partial" && (
                                <span>Partial extraction</span>
                              )}
                              {source.reason && !usable(source) && !container && (
                                <span>{source.reason.replaceAll("_", " ").toLowerCase()}</span>
                              )}
                            </span>
                            {container && (
                              <button
                                className={styles.browseButton}
                                aria-label={`Browse ${source.name}`}
                                onClick={() => {
                                  setArchivePrefix(source.browsePrefix ?? `${source.name} › `);
                                  setArchiveId(source.id);
                                  setArchiveName(source.name);
                                  setSearch("");
                                  setFilter("all");
                                  setSourceLimit(100);
                                }}
                              >
                                Browse contents <Icon name="arrow" size={12} />
                              </button>
                            )}
                          </span>
                        </SourceRow>
                      );
                    })
                  )}
                </div>
                {inventory && (
                  <div className={styles.sourcePaging}>
                    <span>
                      {Math.min(sourceLimit, matchingSources.length).toLocaleString()} of{" "}
                      {matchingSources.length.toLocaleString()} matches
                    </span>
                    {sourceLimit < matchingSources.length && (
                      <button
                        className={styles.textButton}
                        onClick={() => setSourceLimit((limit) => limit + 100)}
                      >
                        Show 100 more
                      </button>
                    )}
                  </div>
                )}
                <div className={styles.sourceFoot}>
                  Choose 1–4 documents or archive members. Search finds sources inside archives too.
                  Originals stay unchanged. Extraction runs locally; exact revisions are frozen for
                  each run.
                </div>
              </aside>

              <div className={styles.workspace}>
                <section className={styles.panel} aria-label="Start a source-grounded run">
                  <div className={styles.composer}>
                    <label className={styles.fieldLabel} htmlFor="cerg-question">
                      What would you like to explore?
                    </label>
                    <textarea
                      id="cerg-question"
                      data-testid="question-input"
                      className={styles.question}
                      value={question}
                      disabled={locked}
                      onChange={(event) => setQuestion(event.target.value)}
                      maxLength={4000}
                      placeholder="Ask a focused question about your selected sources…"
                      aria-describedby="cloud-disclosure question-limit"
                    />
                    {selected.length > 0 && (
                      <div className={styles.selectedChips}>
                        {selected.map((source) => (
                          <span className={styles.selectedChip} key={source.id}>
                            {source.name}
                            <button
                              type="button"
                              disabled={locked}
                              aria-label={`Remove ${source.name}`}
                              onClick={() => toggleSource(source)}
                            >
                              <Icon name="close" size={12} />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <div className={styles.composerFooter}>
                      <small id="question-limit">
                        {question.length.toLocaleString()} / 4,000 characters
                        {jobs.activeJobId ? " · One run is active" : " · One run at a time"}
                      </small>
                      <button
                        className={styles.primaryButton}
                        data-testid="start-run"
                        disabled={!canStart}
                        onClick={() => void start()}
                      >
                        {submitting
                          ? "Starting…"
                          : pending
                            ? "Retry the same request"
                            : "Start a run"}
                        <Icon name="arrow" />
                      </button>
                    </div>
                  </div>
                  <p className={styles.disclosure} id="cloud-disclosure">
                    <Icon name="shield" />
                    <span>
                      Evidence processing and storage stay on this Mac. Claude receives your
                      question, selected passages, lens contributions and drafts for generation and
                      review. Uses your existing Claude account and internet connection.
                    </span>
                  </p>
                </section>

                {currentId ? (
                  <section
                    className={styles.panel}
                    aria-label="Current run"
                    data-testid="run-progress"
                  >
                    <div className={styles.runHeading}>
                      <div>
                        <h2>Run progress</h2>
                        <p>{job?.runId ?? "Reading saved run state…"}</p>
                      </div>
                      <div className={styles.inline}>
                        {job && (
                          <Badge
                            tone={
                              job.status === "complete"
                                ? "good"
                                : job.status === "hold"
                                  ? "warning"
                                  : "running"
                            }
                          >
                            {statusLabel(job)}
                          </Badge>
                        )}
                        <button
                          className={styles.iconButton}
                          aria-label="Refresh run state"
                          disabled={readingResult}
                          onClick={() => setPollVersion((value) => value + 1)}
                        >
                          <Icon name="refresh" />
                        </button>
                      </div>
                    </div>
                    {job && (
                      <>
                        {job.executionKind === "transport_recovery" && job.transportRecovery && (
                          <div
                            className={styles.notice}
                            data-testid="transport-recovery-prior-work"
                          >
                            <strong>Verified prior work</strong>
                            <p>
                              {job.transportRecovery.inheritedStages
                                .map(
                                  (stage) =>
                                    stages.find((item) => item.id === stage)?.label ?? stage,
                                )
                                .join(" · ")}
                            </p>
                            <p>
                              These six stages are inherited from the preserved held parent. The
                              three local steps below admit its captured audit response and finish
                              registration. No new model calls are made.
                            </p>
                            <button
                              className={styles.secondaryButton}
                              onClick={() => openJob(job.transportRecovery!.parentJobId)}
                            >
                              View held parent
                            </button>
                          </div>
                        )}
                        {job.executionKind === "review_recovery" && job.recovery && (
                          <div className={styles.notice} data-testid="recovery-prior-work">
                            <strong>Verified prior work</strong>
                            <p>
                              {job.recovery.inheritedStages
                                .map(
                                  (stage) =>
                                    stages.find((item) => item.id === stage)?.label ?? stage,
                                )
                                .join(" · ")}
                            </p>
                            <p>
                              Reused from the preserved held parent. The fresh recovery steps appear
                              below.
                            </p>
                            <button
                              className={styles.secondaryButton}
                              onClick={() => openJob(job.recovery!.parentJobId)}
                            >
                              View held parent
                            </button>
                          </div>
                        )}
                        <ol className={styles.stages} aria-label="Pipeline stages">
                          {displayedStages.map((stage, index) => {
                            const state = job.completedStages.includes(stage.id)
                              ? "complete"
                              : job.activeStage === stage.id
                                ? job.status === "hold"
                                  ? "hold"
                                  : "running"
                                : "pending";
                            return (
                              <li
                                className={styles.stage}
                                data-state={state}
                                key={stage.id}
                                aria-current={state === "running" ? "step" : undefined}
                              >
                                <span className={styles.stageMarker}>
                                  {state === "complete" ? (
                                    <Icon name="check" size={13} />
                                  ) : state === "hold" ? (
                                    "!"
                                  ) : (
                                    String(index + 1).padStart(2, "0")
                                  )}
                                </span>
                                {stage.label}
                                <span className={styles.srOnly}>: {state}</span>
                              </li>
                            );
                          })}
                        </ol>
                        {job.status === "hold" && (
                          <div
                            className={`${styles.notice} ${styles.hold}`}
                            role="status"
                            data-testid="hold-notice"
                          >
                            <strong>This run is on hold</strong>
                            <p>
                              {job.hold?.message ??
                                "The workflow stopped before acceptance. The run has been preserved for review."}
                            </p>
                            {(recovery?.eligible || pendingRecovery?.parentId === job.id) && (
                              <div>
                                <p>
                                  Create a linked recovery using verified prior work, one unused
                                  summary revision and a fresh qualified audit. This parent stays on
                                  hold.
                                </p>
                                <button
                                  className={styles.secondaryButton}
                                  disabled={
                                    submitting ||
                                    authRequired ||
                                    Boolean(pending) ||
                                    (!pendingRecovery && Boolean(jobs.activeJobId))
                                  }
                                  onClick={() => void recover()}
                                  data-testid="recover-held-review"
                                >
                                  {submitting
                                    ? "Starting recovery…"
                                    : pendingRecovery
                                      ? "Retry same recovery request"
                                      : "Recover held review"}
                                </button>
                              </div>
                            )}
                            {recovery?.existingJobId && (
                              <button
                                className={styles.secondaryButton}
                                onClick={() => openJob(recovery.existingJobId!)}
                              >
                                View linked recovery
                              </button>
                            )}
                            {(transportRecovery?.eligible ||
                              pendingTransportRecovery?.parentId === job.id) && (
                              <div>
                                <p>
                                  Create a linked local recovery to revalidate and admit the exact
                                  preserved audit response, then register the accepted result. This
                                  parent stays on hold. No new model calls are made.
                                </p>
                                <button
                                  className={styles.secondaryButton}
                                  disabled={
                                    submitting ||
                                    authRequired ||
                                    Boolean(pending) ||
                                    Boolean(pendingRecovery) ||
                                    (!pendingTransportRecovery && Boolean(jobs.activeJobId))
                                  }
                                  onClick={() => void recoverPreservedAudit()}
                                  data-testid="recover-preserved-audit"
                                >
                                  {submitting
                                    ? "Starting local recovery…"
                                    : pendingTransportRecovery
                                      ? "Retry same preserved-audit recovery"
                                      : "Recover preserved audit"}
                                </button>
                              </div>
                            )}
                            {transportRecovery?.existingJobId && (
                              <button
                                className={styles.secondaryButton}
                                onClick={() => openJob(transportRecovery.existingJobId!)}
                              >
                                View preserved-audit recovery
                              </button>
                            )}
                            {job.hold?.code && <span className={styles.hash}>{job.hold.code}</span>}
                            <p>
                              {job.active
                                ? "This job still has an active lock and requires host reconciliation. A new run cannot start yet."
                                : "No failed draft is shown. Review the source selection or question before starting a new run."}
                            </p>
                          </div>
                        )}
                        <p className={styles.runNote}>
                          {job.question}
                          <br />
                          <span className={styles.muted}>
                            {job.sources.length} source{job.sources.length === 1 ? "" : "s"} ·{" "}
                            {job.completedStages.length} of {displayedStages.length}{" "}
                            {job.executionKind === "transport_recovery"
                              ? "local recovery"
                              : job.executionKind === "review_recovery"
                                ? "fresh recovery"
                                : "pipeline"}{" "}
                            stages complete · {time(job.updatedAt)}
                          </span>
                        </p>
                      </>
                    )}
                    {readingResult && (
                      <div
                        className={styles.notice}
                        role="status"
                        aria-live="polite"
                        data-testid="result-verification"
                      >
                        <strong>Verifying saved result…</strong>
                        <p>
                          The run is complete. Studio is checking its source revisions and citations
                          before displaying the accepted result. Large files can take several
                          minutes.
                        </p>
                      </div>
                    )}
                    {pollError && (
                      <div className={`${styles.notice} ${styles.hold}`} role="alert">
                        <strong>Observation interrupted</strong>
                        <p>{pollError}</p>
                        <p>
                          The saved run has not been restarted. Refresh its state to continue
                          observing the same run.
                        </p>
                      </div>
                    )}
                  </section>
                ) : (
                  <section className={styles.panel}>
                    <div className={styles.empty}>
                      <div className={styles.emptyMark}>
                        <Icon name="book" size={25} />
                      </div>
                      <h2>Start with the evidence.</h2>
                      <p>
                        Pick up to four documents and ask a focused question. Progress and accepted
                        results will appear here.
                      </p>
                    </div>
                  </section>
                )}

                {result && (
                  <section
                    className={styles.panel}
                    aria-label="Verified run result"
                    data-testid="accepted-result"
                  >
                    <div className={styles.resultHeading}>
                      <div>
                        <h2>Accepted result</h2>
                        <span className={styles.muted}>
                          Proposed, noncanonical draft ·{" "}
                          {result.auditSummary
                            ? `${result.auditSummary.reviewedClaims} claims and ${result.auditSummary.reviewedLimitations} limitations passed audit`
                            : "audit passed"}
                        </span>
                      </div>
                      <button
                        className={styles.secondaryButton}
                        onClick={() =>
                          setCitationIds(result.citations.map((citation) => citation.id))
                        }
                      >
                        <Icon name="book" />
                        View source evidence
                      </button>
                    </div>
                    <div className={styles.resultBody}>
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        rehypePlugins={[rehypeSanitize]}
                        skipHtml
                        components={{
                          a: ({ children }) => <span>{children}</span>,
                          img: () => null,
                        }}
                      >
                        {displayResultMarkdown(result.markdown)}
                      </ReactMarkdown>
                      <h3>Source citations</h3>
                      <div className={styles.citationButtons}>
                        {result.citations.map((citation) => (
                          <button
                            className={styles.citationButton}
                            key={citation.id}
                            onClick={() => setCitationIds([citation.id])}
                          >
                            {citation.id} · {locatorLabel(citation)}
                          </button>
                        ))}
                      </div>
                      <h3>Coverage</h3>
                      <p className={styles.muted}>
                        {result.coverage.selectedWindows} windows ·{" "}
                        {result.coverage.selectedCharacters.toLocaleString()} selected characters
                      </p>
                      <ul className={styles.limitations}>
                        {result.coverage.files.map((file) => (
                          <li key={file.name}>
                            <strong>{file.name}</strong> — {bytes(file.selectedBytes)} of text
                            selected; {bytes(file.omittedBytes)} outside the selected excerpts.
                            {file.extractedBytes !== undefined && (
                              <span className={styles.coverageDetail}>
                                Original: {bytes(file.originalBytes ?? 0)} · extracted text:{" "}
                                {bytes(file.extractedBytes)}.
                                {file.extractionProcessedUnits !== undefined &&
                                  ` ${file.extractionProcessedUnits.toLocaleString()} extraction units processed; ${(file.extractionOmittedUnits ?? 0).toLocaleString()} omitted.`}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                      <p className={styles.muted}>
                        Generation and review: Claude Opus 5.5 in separate process contexts. This is
                        not human approval, publication approval, or canonical admission.
                      </p>
                    </div>
                  </section>
                )}

                <section
                  className={styles.panel}
                  aria-label="Run history"
                  data-testid="run-history"
                >
                  <div className={styles.panelHeading}>
                    <div>
                      <h2>Run history</h2>
                      <small>Saved runs on this host</small>
                    </div>
                    <button
                      className={styles.iconButton}
                      aria-label="Refresh run history"
                      onClick={() => void refreshHistory()}
                    >
                      <Icon name="refresh" />
                    </button>
                  </div>
                  {jobs.jobs.length ? (
                    <div className={styles.historyList}>
                      {jobs.jobs.map((entry) => (
                        <button
                          className={styles.historyItem}
                          key={entry.id}
                          aria-pressed={entry.id === currentId}
                          onClick={() => openJob(entry.id)}
                        >
                          <span className={styles.historyText}>
                            <strong>{entry.question}</strong>
                            <small>
                              {entry.executionKind === "transport_recovery"
                                ? "Preserved-audit recovery · "
                                : entry.executionKind === "review_recovery"
                                  ? "Review recovery · "
                                  : ""}
                              {time(entry.createdAt)} · {entry.sources.length} sources ·{" "}
                              {entry.runId}
                            </small>
                          </span>
                          <Badge
                            tone={
                              entry.status === "complete"
                                ? "good"
                                : entry.status === "hold"
                                  ? "warning"
                                  : "running"
                            }
                          >
                            {statusLabel(entry)}
                          </Badge>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className={styles.loading}>
                      {loading
                        ? "Reading run history…"
                        : "No saved browser runs yet. Your first run will appear here."}
                    </p>
                  )}
                </section>
              </div>
            </div>
            {runtime && (
              <footer className={styles.footer}>
                <ul className={styles.healthList}>
                  <li>Database: {runtime.health.database ? "available" : "unavailable"}</li>
                  <li>Embeddings: {runtime.health.embedding ? "available" : "unavailable"}</li>
                  <li>Claude account: {runtime.health.account ? "connected" : "unavailable"}</li>
                  <li>
                    Runtime {runtime.version}:{" "}
                    {runtime.verifiedInstallation
                      ? "installation verified"
                      : "installation not verified"}
                  </li>
                </ul>
                <p>
                  • AntiGod_:_NotGod • · CERG-R(ASe)LDLOMLAN · S13 + S26
                  {lastRead ? ` · Last observation ${time(lastRead)}` : ""}
                </p>
              </footer>
            )}
          </>
        )}
      </main>
      {!authRequired && citationIds && result && (
        <CitationDialog citations={activeCitations} onClose={closeCitations} />
      )}
    </div>
  );
}
