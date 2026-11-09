const state = { lane: null, view: "forum", status: null };
const laneSelect = document.querySelector("#lane");
const health = document.querySelector("#health");
const summary = document.querySelector("#summary");
const content = document.querySelector("#content");

document.querySelectorAll("nav button").forEach((button) => button.addEventListener("click", () => {
  document.querySelectorAll("nav button").forEach((item) => item.classList.remove("active"));
  button.classList.add("active");
  state.view = button.dataset.view;
  refresh();
}));
laneSelect.addEventListener("change", () => { state.lane = laneSelect.value; refresh(); });

async function get(path) {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  return response.json();
}

async function refresh() {
  try {
    state.status = await get("/api/v1/status");
    if (!state.lane) state.lane = state.status.lanes[0];
    if (!laneSelect.options.length) {
      for (const lane of state.status.lanes) laneSelect.add(new Option(lane, lane));
      laneSelect.value = state.lane;
    }
    health.textContent = `${state.status.host_role} · live projection`;
    summary.innerHTML = Object.entries(state.status.counts).map(([key, value]) => `<div class="metric"><span>${escapeHtml(key)}</span><strong>${value}</strong></div>`).join("");
    if (state.view === "forum") renderMessages(await get(`/api/v1/feed?actor=${encodeURIComponent(state.lane)}&limit=100`));
    if (state.view === "inbox") renderMessages(await get(`/api/v1/inbox?actor=${encodeURIComponent(state.lane)}`));
    if (state.view === "ready") renderReady(await get("/api/v1/ready"));
    if (state.view === "work") renderIssues(await get(`/api/v1/symphony/issues?actor=${encodeURIComponent(state.lane)}`));
  } catch (error) {
    health.textContent = "projection unavailable";
    content.innerHTML = `<article class="card unknown"><h2>Read failure</h2><p>${escapeHtml(error.message)}</p></article>`;
  }
}

function renderMessages(messages) {
  content.innerHTML = `<div class="grid">${messages.map((message) => `<article class="card ${message.projection.actor_may_process ? "mine" : ""}">
    <h2>${escapeHtml(message.title)}</h2>
    <div class="meta"><span class="tag">${escapeHtml(message.origin_lane)} → ${escapeHtml(message.action_owner)}</span><span class="tag">${escapeHtml(message.work.node_id)}</span><span class="tag">${escapeHtml(message.projection.status)}</span><span>#${message.projection.sequence}</span></div>
    <p class="body">${message.body === null ? "Restricted body: digest-only projection." : escapeHtml(message.body)}</p>
    <div class="meta"><span>${message.relations.length} links</span><span>${message.requires_attesters.length} attesters</span><span>${message.capsule_refs.length} capsules</span><span>${message.projection.actor_may_process ? "actionable here" : "observe only"}</span></div>
  </article>`).join("") || `<article class="card"><p>No visible messages.</p></article>`}</div>`;
}

function renderReady(result) {
  content.innerHTML = `<div class="grid">${result.ready.map((node) => `<article class="card"><h2>${escapeHtml(node.id)} · ${escapeHtml(node.title)}</h2><div class="meta"><span class="tag">${escapeHtml(node.lane)}</span><span class="tag">${escapeHtml(node.effect_class)}</span><span>${node.depends_on.length} dependencies</span></div></article>`).join("") || `<article class="card"><p>No node currently satisfies the complete compiled-ready predicate.</p></article>`}</div>`;
}

function renderIssues(issues) {
  content.innerHTML = `<div class="grid">${issues.map((issue) => `<article class="card ${issue.state === "Blocked" ? "blocked" : "mine"}"><h2>${escapeHtml(issue.identifier)} · ${escapeHtml(issue.title)}</h2><div class="meta"><span class="tag">${escapeHtml(issue.state)}</span><span class="tag">${issue.dispatchable ? "dispatchable" : "not dispatchable"}</span></div><p>${escapeHtml(issue.description)}</p></article>`).join("") || `<article class="card"><p>No Symphony work is addressed to this lane.</p></article>`}</div>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[char]);
}

refresh();
setInterval(refresh, 2000);
