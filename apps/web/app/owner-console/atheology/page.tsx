"use client";

import { useEffect, useRef, useState } from "react";

import type {
  AtheologyConsoleData,
  AtheologyInteractiveResult,
  AtheologyPerspective,
  AtheologyRequest,
} from "../../../lib/agng-atheology-definition";
import { api } from "../../../lib/client-api";
import styles from "./atheology.module.css";

const questions = [
  "What remains when a sacred name loses its authority?",
  "Can memory persist without obligating attachment?",
  "What distinguishes an open question from a protected void?",
  "Can the Good exceed the name given to it?",
];

export default function AtheologyPage() {
  const [perspective, setPerspective] = useState<AtheologyPerspective>("public");
  const [data, setData] = useState<AtheologyConsoleData | null>(null);
  const [prompt, setPrompt] = useState(questions[0]!);
  const [form, setForm] = useState<AtheologyRequest["form"]>("parable");
  const [selected, setSelected] = useState<string[]>([]);
  const [result, setResult] = useState<AtheologyInteractiveResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("all");
  const [localOwnerMode, setLocalOwnerMode] = useState(false);
  const [locked, setLocked] = useState(false);
  const [unlockEpoch, setUnlockEpoch] = useState(0);
  const capabilityInput = useRef<HTMLInputElement>(null);
  const abortRequest = useRef<AbortController | null>(null);
  const epoch = useRef(0);

  useEffect(() => {
    const current = ++epoch.current;
    api<{ localOwnerMode: boolean; authenticated: boolean }>("/api/owner-console/atheology/session")
      .then(async (session) => {
        if (epoch.current !== current) return null;
        setLocalOwnerMode(session.localOwnerMode);
        setLocked(session.localOwnerMode && !session.authenticated);
        if (session.localOwnerMode && !session.authenticated) return null;
        return api<AtheologyConsoleData>(`/api/owner-console/atheology?perspective=${perspective}`);
      })
      .then((value) => {
        if (value && epoch.current === current) {
          setData(value);
          setSelected(value.run.sourceWitnesses.slice(0, 2).map((source) => source.sourceId));
        }
      })
      .catch((caught: unknown) => {
        if (epoch.current === current)
          setError(caught instanceof Error ? caught.message : "The reading room could not open.");
      });
  }, [perspective, unlockEpoch]);

  async function unlock(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const capability = capabilityInput.current?.value ?? "";
    if (capabilityInput.current) capabilityInput.current.value = "";
    setBusy(true);
    setError("");
    try {
      await api("/api/owner-console/atheology/session", {
        method: "POST",
        body: JSON.stringify({ capability }),
      });
      setUnlockEpoch((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The room could not unlock.");
    } finally {
      setBusy(false);
    }
  }

  async function lock() {
    epoch.current += 1;
    setData(null);
    setResult(null);
    setPrompt("");
    setSelected([]);
    setLocked(true);
    try {
      await api("/api/owner-console/atheology/session", { method: "DELETE" });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The session could not close.");
    }
  }

  function switchPerspective(next: AtheologyPerspective) {
    if (next === perspective) return;
    epoch.current += 1;
    setData(null);
    setResult(null);
    setSelected([]);
    setError("");
    setPrompt(questions[0]!);
    setFilter("all");
    setPerspective(next);
  }

  async function play() {
    if (!data || busy) return;
    setBusy(true);
    setError("");
    const current = epoch.current;
    const controller = new AbortController();
    abortRequest.current = controller;
    try {
      const value = await api<{ result: AtheologyInteractiveResult; requestsRemaining: number }>(
        "/api/owner-console/atheology",
        {
          method: "POST",
          signal: controller.signal,
          body: JSON.stringify({
            perspective,
            prompt,
            form,
            sourceIds: selected,
            requestId: crypto.randomUUID(),
          }),
        },
      );
      if (current === epoch.current) {
        setResult(value.result);
        setData((previous) =>
          previous ? { ...previous, requestsRemaining: value.requestsRemaining } : previous,
        );
      }
    } catch (caught) {
      if (current === epoch.current)
        setError(
          controller.signal.aborted
            ? "Cancelled. The provider may have begun processing; this attempt remains reserved."
            : caught instanceof Error
              ? caught.message
              : "Generation could not complete.",
        );
    } finally {
      abortRequest.current = null;
      setBusy(false);
    }
  }

  function download() {
    if (!result) return;
    const text = `# ${result.draft.title}\n\n${result.draft.body}\n\nInterpretive leap: ${result.draft.interpretiveLeap}\n\nSources: ${result.draft.sourceIds.join(", ")}\n\nGENERATED · ${result.provider} / ${result.model}\nPerspective: ${result.perspective}\nParent run: ${result.parentRunId}\n${result.runId}\n\nOwner review · publication pending.\n`;
    const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${result.runId}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const entries = (data?.run.entries ?? []).filter(
    (entry) => filter === "all" || entry.form === filter,
  );
  const forms = [...new Set((data?.run.entries ?? []).map((entry) => entry.form))];

  return (
    <div className={styles.room}>
      <header className={styles.hero}>
        <p className={styles.eyebrow}>• AntiGod_:_NotGod • / Run 08</p>
        <div className={styles.heroLine}>
          <h1>
            AGNG
            <br />
            <em>Atheology</em>
          </h1>
          <span className={styles.seal} aria-hidden="true">
            ∅
          </span>
        </div>
        <p className={styles.subtitle}>The name, the absence, and what remains.</p>
        <p className={styles.intro}>
          A reading room for parables, aphorisms, and unfinished questions. Move between the
          critique of a divine name and the inward life of a question.
        </p>
        <nav className={styles.tabs} aria-label="Reading perspective">
          <button
            type="button"
            aria-pressed={perspective === "public"}
            disabled={busy}
            onClick={() => switchPerspective("public")}
          >
            Public Atheology <span>Release candidate</span>
          </button>
          <button
            type="button"
            aria-pressed={perspective === "private"}
            disabled={busy || data?.mock}
            onClick={() => switchPerspective("private")}
          >
            Private Theology <span>Owner reflection</span>
          </button>
        </nav>
      </header>
      <div className={styles.status}>
        <span>
          {perspective === "public" ? "PUBLIC PERSPECTIVE · OWNER REVIEW" : "PRIVATE · OWNER ONLY"}
        </span>
        <span>{localOwnerMode ? "LOCAL OWNER CAPABILITY" : "OWNER READING ROOM"}</span>
      </div>
      {localOwnerMode && !locked && (
        <button type="button" className={styles.lock} disabled={busy} onClick={() => void lock()}>
          Lock private reading room
        </button>
      )}
      {locked && (
        <section className={styles.unlock} aria-labelledby="unlock-heading">
          <p className={styles.eyebrow}>This Mac · Owner only</p>
          <h2 id="unlock-heading">Unlock the reading room.</h2>
          <p>
            Use the capability in your private local{" "}
            <code>~/.agng-local/atheology/OWNER_CAPABILITY.json</code> file. This grants access only
            to this Atheology run.
          </p>
          <form onSubmit={(event) => void unlock(event)}>
            <label htmlFor="atheology-capability">Local Owner capability</label>
            <input
              id="atheology-capability"
              ref={capabilityInput}
              type="password"
              autoComplete="off"
              spellCheck={false}
              maxLength={43}
              required
            />
            <button type="submit" className={styles.play} disabled={busy}>
              {busy ? "Unlocking…" : "Open the room"}
            </button>
          </form>
        </section>
      )}
      {error && (
        <div role="alert" className={styles.error}>
          {error} <a href="/sign-in">Owner sign-in</a>
        </div>
      )}
      {!locked && (
        <section className={styles.composer} aria-labelledby="generate-heading">
          <div>
            <p className={styles.eyebrow}>An invitation to think</p>
            <h2 id="generate-heading">
              Give the question
              <br />
              another form.
            </h2>
            <p>
              Your question and the selected source windows are sent to OpenAI to create one short
              response. The app does not automatically save your prompt or result. Download is your
              explicit choice.
            </p>
            <p className={styles.note}>
              {data
                ? `${data.requestsRemaining} requests remain in the session/day allowance.`
                : "Opening the frozen reading package…"}{" "}
              Publication remains pending.
            </p>
          </div>
          <div className={styles.controls}>
            <label htmlFor="atheology-form">Literary form</label>
            <select
              id="atheology-form"
              value={form}
              onChange={(event) => setForm(event.target.value as AtheologyRequest["form"])}
            >
              <option value="parable">Parable</option>
              <option value="aphorism">Aphorism</option>
              <option value="aporia">Aporia</option>
              <option value="short_essay">Short essay</option>
            </select>
            <label htmlFor="atheology-question">Your question</label>
            <textarea
              id="atheology-question"
              rows={4}
              maxLength={1200}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="Let one question remain open…"
            />
            <div className={styles.questionChips}>
              {questions.map((question, index) => (
                <button key={question} type="button" onClick={() => setPrompt(question)}>
                  Question {index + 1}
                </button>
              ))}
            </div>
            <fieldset>
              <legend>Frozen source windows · choose up to three</legend>
              {data?.run.sourceWitnesses.map((source) => (
                <label key={source.sourceId} className={styles.checkbox}>
                  <input
                    type="checkbox"
                    checked={selected.includes(source.sourceId)}
                    disabled={!selected.includes(source.sourceId) && selected.length >= 3}
                    onChange={(event) =>
                      setSelected((previous) =>
                        event.target.checked
                          ? [...previous, source.sourceId]
                          : previous.filter((id) => id !== source.sourceId),
                      )
                    }
                  />
                  <span>
                    {source.title}
                    <small>
                      {source.sourceId} · {source.locator}
                    </small>
                  </span>
                </label>
              ))}
            </fieldset>
            <button
              type="button"
              className={styles.play}
              disabled={
                busy ||
                !data ||
                data.requestsRemaining === 0 ||
                selected.length === 0 ||
                prompt.trim().length === 0
              }
              onClick={() => void play()}
            >
              {busy
                ? "Composing…"
                : data?.mock
                  ? "Play a demonstration"
                  : `Generate a ${form.replaceAll("_", " ")}`}{" "}
              <span aria-hidden="true">↗</span>
            </button>
            {busy && (
              <button
                type="button"
                className={styles.download}
                onClick={() => abortRequest.current?.abort()}
              >
                Cancel generation
              </button>
            )}
          </div>
        </section>
      )}
      {result && (
        <article className={styles.newEntry} aria-live="polite">
          <p className={styles.eyebrow}>
            {result.form.replaceAll("_", " ")} ·{" "}
            {result.provider === "deterministic_mock" ? "Demonstration" : "New OpenAI response"}
          </p>
          <h2>{result.draft.title}</h2>
          <div className={styles.prose}>{result.draft.body}</div>
          <p className={styles.note}>Interpretive leap: {result.draft.interpretiveLeap}</p>
          <p className={styles.note}>Source windows: {result.draft.sourceIds.join(" · ")}</p>
          <button type="button" onClick={download} className={styles.download}>
            Download this private draft ↓
          </button>
        </article>
      )}
      <section className={styles.collection} aria-labelledby="collection-heading">
        <div className={styles.collectionHeading}>
          <div>
            <p className={styles.eyebrow}>The frozen generation</p>
            <h2 id="collection-heading">
              {perspective === "public" ? "At the edge of the name" : "The question within"}
            </h2>
          </div>
          <label>
            Read
            <select value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="all">All forms</option>
              {forms.map((value) => (
                <option key={value} value={value}>
                  {value.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className={styles.entries}>
          {entries.map((entry, index) => (
            <article key={entry.entryId} className={styles.entry}>
              <p className={styles.eyebrow}>
                {String(index + 1).padStart(2, "0")} / {entry.form.replaceAll("_", " ")}
              </p>
              <h3>{entry.title}</h3>
              <div className={styles.prose}>{entry.body}</div>
              <details>
                <summary>Read the lineage</summary>
                <p>
                  {entry.evidenceClass} ·{" "}
                  {entry.sourceIds.join(" · ") || "Original literary invention"}
                </p>
                <p>{entry.interpretiveLeap}</p>
              </details>
            </article>
          ))}
        </div>
        {data && entries.length === 0 && (
          <p className={styles.empty}>This part of the reading package has no entries yet.</p>
        )}
      </section>
      <footer className={styles.footer}>
        <span>AGNG Atheology · S13 / S26 structured owner review</span>
        <span>Research → generation → review</span>
        <p>
          {data?.run.runId ?? "Awaiting the run package"} · {data?.run.status ?? "Loading"}.
          Canonical admission, independent audit, GREEN and LIVE are separate determinations.
        </p>
      </footer>
    </div>
  );
}
