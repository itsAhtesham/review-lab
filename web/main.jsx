import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

function App() {
  const [{ rows, ai }, setData] = useState({ rows: [] });
  const [selected, select] = useState();
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  const [copied, copy] = useState(false);
  const item = rows.find((r) => r.id === selected) || rows[0];
  async function refresh() {
    const response = await fetch("/api/reviews");
    if (!response.ok) throw Error("Could not load reviews.");
    setData(await response.json());
  }
  useEffect(() => {
    const poll = () =>
      refresh().catch(() =>
        warn("Cannot reach server. Check npm start and reload."),
      );
    poll();
    const timer = setInterval(poll, 2500);
    return () => clearInterval(timer);
  }, []);
  async function create(file) {
    warn("");
    wait(true);
    try {
      const response = await fetch(
        "/api/reviews?" +
          (file ? "name=" + encodeURIComponent(file.name) : "demo=1"),
        {
          method: "POST",
          ...(file
            ? { body: file, headers: { "Content-Type": "application/zip" } }
            : {}),
        },
      );
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      await refresh();
      select(result.id);
      copy(false);
    } catch (e) {
      warn(e.message);
    } finally {
      wait(false);
    }
  }
  const cmd =
    item &&
    "curl -fsS " + location.origin + "/api/setup/review/" + item.id + " | bash";
  return (
    <>
      <header>
        <div>
          <b>
            <i>±</i> Review Lab
          </b>
          <small>● &nbsp; {ai ? "OpenAI enabled" : "Local demo rules"}</small>
        </div>
      </header>
      <main>
        <span className="eyebrow">WORKSPACE &nbsp; / &nbsp; LOCAL</span>
        <h1>Code reviews</h1>
        <p>
          Compare a project folder with its original version and review the
          changes.
        </p>
        <section className="grid">
          <aside>
            <h2>New review</h2>
            <p>
              Start with the cart example or upload your original source ZIP.
            </p>
            <button disabled={busy} onClick={() => create()}>
              ＋ &nbsp; Try the example
            </button>
            <label>
              ↑ &nbsp; Upload baseline ZIP
              <input
                aria-label="Upload baseline ZIP"
                type="file"
                disabled={busy}
                accept=".zip"
                onChange={(e) => {
                  if (e.target.files[0]) create(e.target.files[0]);
                  e.target.value = "";
                }}
              />
            </label>
            <p className="note">
              Use a ZIP with files at the root. Exclude secrets. Maximum 5 MB.
            </p>
            {error && <p role="alert">{error}</p>}
            <hr />
            <h3>RECENT REVIEWS</h3>
            {!rows.length && <p>No sessions yet.</p>}
            {rows.map((r) => (
              <button
                className={"row " + (r === item ? "active" : "")}
                key={r.id}
                onClick={() => {
                  select(r.id);
                  copy(false);
                }}
              >
                {r.name}
                <small>
                  {r.status} · {new Date(r.created).toLocaleTimeString()}
                </small>
              </button>
            ))}
          </aside>
          <article>
            <div className="top">
              <h2>{item?.name || "Your first review"}</h2>
              <span>{item?.status || "Guide"}</span>
            </div>
            {item?.result ? (
              <>
                <p>
                  {item.ai ? "OpenAI" : "Demo rule"} · {item.result.summary}
                </p>
                <hr />
                <h3>FINDINGS ({item.result.findings.length})</h3>
                {item.result.findings.map((f, i) => (
                  <section key={i}>
                    <b>{f.file}</b>
                    <pre>+ {f.evidence}</pre>
                    <p>{f.comment}</p>
                  </section>
                ))}
              </>
            ) : item && item.status !== "ready" ? (
              <p role="status">
                {
                  {
                    claimed: "Waiting for your terminal confirmation…",
                    reviewing: "Reviewing approved changes…",
                    failed:
                      "Review failed. Check server settings and create another session.",
                    cancelled: "Cancelled. Create a new session to try again.",
                  }[item.status]
                }
              </p>
            ) : (
              <>
                <p>
                  {item
                    ? "Run this one-time command in a terminal on this computer."
                    : "Choose an example or upload a ZIP to generate a terminal command."}
                </p>
                <pre>
                  <small>● ● ● &nbsp; &nbsp; BASH</small>
                  {cmd || "$  Waiting for a session…"}
                </pre>
                {cmd && (
                  <button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(cmd);
                        copy(true);
                      } catch {
                        warn("Select and copy the command manually.");
                      }
                    }}
                  >
                    {copied ? "Copied ✓" : "Copy command"}
                  </button>
                )}
                <hr />
                <h3>WHAT HAPPENS NEXT</h3>
                {[
                  "Choose a folder",
                  "Approve the diff",
                  "Read the findings",
                ].map((title, i) => (
                  <div className="step" key={title}>
                    <strong>{i + 1}</strong>
                    <div>
                      <b>{title}</b>
                      <p>
                        {
                          [
                            item?.demo !== false
                              ? "Press Enter to use the sample cart, or type a project path."
                              : "Enter the path to the edited project root.",
                            "Inspect changes in the terminal. Type yes to share them with the local server" +
                              ((item?.ai ?? ai) ? " and OpenAI." : "."),
                            "Results appear here automatically.",
                          ][i]
                        }
                      </p>
                    </div>
                  </div>
                ))}
                {item && (
                  <p className="note">
                    Valid for one hour. Inspect the{" "}
                    <a href={"/api/setup/review/" + item.id}>script</a> and{" "}
                    <a href="/agent.mjs">agent</a> before running.
                  </p>
                )}
              </>
            )}
          </article>
        </section>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
