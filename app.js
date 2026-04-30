import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {
  getDatabase,
  ref,
  push,
  onValue,
  runTransaction,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-database.js";
import { firebaseConfig } from "./firebase-config.js";

const NAME_KEY = "mc-suggestions:player-name";
const MAX_NAME_LEN = 32;
const MAX_COMMENT_LEN = 500;

const els = {
  playerName: document.getElementById("player-name"),
  saveName: document.getElementById("save-name"),
  identityStatus: document.getElementById("identity-status"),
  form: document.getElementById("suggestion-form"),
  sName: document.getElementById("s-name"),
  sDescription: document.getElementById("s-description"),
  sLink: document.getElementById("s-link"),
  submit: document.getElementById("submit-suggestion"),
  formStatus: document.getElementById("form-status"),
  list: document.getElementById("suggestions"),
  listStatus: document.getElementById("list-status"),
  sort: document.getElementById("sort"),
};

let db = null;
let suggestionsCache = {};

function setStatus(node, message, kind) {
  node.textContent = message || "";
  node.classList.remove("error", "success");
  if (kind) node.classList.add(kind);
}

function sanitizeName(raw) {
  return (raw || "").trim().slice(0, MAX_NAME_LEN);
}

// Firebase keys can't contain . $ # [ ] / — encode for safe use as a vote key.
function encodeNameKey(name) {
  return encodeURIComponent(name.toLowerCase()).replace(/\./g, "%2E");
}

function getStoredName() {
  try {
    return sanitizeName(localStorage.getItem(NAME_KEY) || "");
  } catch {
    return "";
  }
}

function storeName(name) {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    /* ignore */
  }
}

function isValidUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDate(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// Treat legacy boolean `true` as +1 so older data stays consistent.
function voteValue(v) {
  if (v === true || v === 1) return 1;
  if (v === -1) return -1;
  return 0;
}

function calcScore(votes) {
  if (!votes) return 0;
  return Object.values(votes).reduce((sum, v) => sum + voteValue(v), 0);
}

function initIdentity() {
  const stored = getStoredName();
  if (stored) {
    els.playerName.value = stored;
    setStatus(els.identityStatus, `Signed in as ${stored}.`, "success");
  }

  els.saveName.addEventListener("click", () => {
    const name = sanitizeName(els.playerName.value);
    if (!name) {
      setStatus(els.identityStatus, "Please enter a name.", "error");
      return;
    }
    storeName(name);
    setStatus(els.identityStatus, `Signed in as ${name}.`, "success");
    render();
  });

  els.playerName.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      els.saveName.click();
    }
  });
}

function requireName() {
  const name = sanitizeName(els.playerName.value || getStoredName());
  if (!name) {
    setStatus(
      els.identityStatus,
      "Enter your name above before suggesting, voting or commenting.",
      "error",
    );
    els.playerName.focus();
    return null;
  }
  storeName(name);
  return name;
}

function initSuggestionForm() {
  els.form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = requireName();
    if (!name) return;

    const sName = els.sName.value.trim();
    const description = els.sDescription.value.trim();
    const link = els.sLink.value.trim();

    if (!sName || !description || !link) {
      setStatus(els.formStatus, "All fields are required.", "error");
      return;
    }
    if (!isValidUrl(link)) {
      setStatus(els.formStatus, "Link must be a valid http(s) URL.", "error");
      return;
    }

    els.submit.disabled = true;
    setStatus(els.formStatus, "Submitting…");

    try {
      await push(ref(db, "suggestions"), {
        name: sName,
        description,
        link,
        suggestedBy: name,
        createdAt: serverTimestamp(),
        votes: { [encodeNameKey(name)]: 1 },
        voteCount: 1,
      });
      els.form.reset();
      setStatus(els.formStatus, "Suggestion added. Thanks!", "success");
    } catch (err) {
      console.error(err);
      setStatus(els.formStatus, `Failed to submit: ${err.message}`, "error");
    } finally {
      els.submit.disabled = false;
    }
  });
}

async function castVote(suggestionId, direction) {
  const name = requireName();
  if (!name) return;
  const key = encodeNameKey(name);
  const suggestionRef = ref(db, `suggestions/${suggestionId}`);

  try {
    await runTransaction(suggestionRef, (current) => {
      if (current === null) return current;
      const votes = current.votes || {};
      const existingDir = voteValue(votes[key]);
      if (existingDir === direction) {
        delete votes[key]; // toggle off
      } else {
        votes[key] = direction;
      }
      current.votes = votes;
      current.voteCount = calcScore(votes);
      return current;
    });
  } catch (err) {
    console.error(err);
    setStatus(els.listStatus, `Vote failed: ${err.message}`, "error");
  }
}

async function addComment(suggestionId, rawText) {
  const name = requireName();
  if (!name) return false;
  const text = (rawText || "").trim().slice(0, MAX_COMMENT_LEN);
  if (!text) return false;

  try {
    await push(ref(db, `suggestions/${suggestionId}/comments`), {
      by: name,
      text,
      createdAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    console.error(err);
    setStatus(els.listStatus, `Comment failed: ${err.message}`, "error");
    return false;
  }
}

function getSortedSuggestions() {
  const entries = Object.entries(suggestionsCache).map(([id, s]) => ({
    id,
    ...s,
    score: calcScore(s.votes),
  }));
  const mode = els.sort.value;
  if (mode === "newest") {
    entries.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } else if (mode === "oldest") {
    entries.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  } else {
    entries.sort((a, b) => {
      const diff = b.score - a.score;
      if (diff !== 0) return diff;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
  }
  return entries;
}

function renderComments(item) {
  const raw = item.comments || {};
  const list = Object.entries(raw)
    .map(([id, c]) => ({ id, ...c }))
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

  const itemsHtml = list
    .map(
      (c) => `
        <li class="comment">
          <div class="comment-head">
            <span class="comment-by">${escapeHtml(c.by || "anonymous")}</span>
            <span class="comment-time">${escapeHtml(formatDate(c.createdAt))}</span>
          </div>
          <p class="comment-text">${escapeHtml(c.text || "")}</p>
        </li>`,
    )
    .join("");

  const summaryLabel = `💬 ${list.length} comment${list.length === 1 ? "" : "s"}`;
  const openAttr = list.length > 0 ? "open" : "";

  return `
    <details class="comments" ${openAttr}>
      <summary>${summaryLabel}</summary>
      ${list.length ? `<ul class="comment-list">${itemsHtml}</ul>` : ""}
      <form class="comment-form" data-id="${item.id}">
        <textarea
          name="comment"
          maxlength="${MAX_COMMENT_LEN}"
          rows="2"
          placeholder="Add a comment…"
          required
        ></textarea>
        <button type="submit">Post comment</button>
      </form>
    </details>
  `;
}

function render() {
  const items = getSortedSuggestions();
  els.list.innerHTML = "";

  if (items.length === 0) {
    setStatus(els.listStatus, "No suggestions yet. Be the first!");
    return;
  }
  setStatus(
    els.listStatus,
    `${items.length} suggestion${items.length === 1 ? "" : "s"}.`,
  );

  const myKey = encodeNameKey(sanitizeName(els.playerName.value || getStoredName()));

  for (const item of items) {
    const li = document.createElement("li");
    li.className = "suggestion";

    const myVote = myKey ? voteValue((item.votes || {})[myKey]) : 0;
    const score = item.score;

    li.innerHTML = `
      <div class="vote">
        <button class="vote-btn up ${myVote === 1 ? "voted-up" : ""}" data-id="${item.id}" data-dir="1" type="button" aria-label="${myVote === 1 ? "Remove upvote" : "Upvote"}">▲</button>
        <div class="vote-count ${score > 0 ? "positive" : score < 0 ? "negative" : ""}">${score}</div>
        <button class="vote-btn down ${myVote === -1 ? "voted-down" : ""}" data-id="${item.id}" data-dir="-1" type="button" aria-label="${myVote === -1 ? "Remove downvote" : "Downvote"}">▼</button>
      </div>
      <div class="suggestion-body">
        <h3>${escapeHtml(item.name || "Untitled")}</h3>
        <p class="meta">
          Suggested by <strong>${escapeHtml(item.suggestedBy || "anonymous")}</strong>
          ${item.createdAt ? ` · ${escapeHtml(formatDate(item.createdAt))}` : ""}
        </p>
        <p class="description">${escapeHtml(item.description || "")}</p>
        <p><a href="${escapeHtml(item.link || "#")}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.link || "")}</a></p>
        ${renderComments(item)}
      </div>
    `;

    li.querySelectorAll(".vote-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const dir = parseInt(btn.dataset.dir, 10);
        castVote(btn.dataset.id, dir);
      });
    });

    const commentForm = li.querySelector(".comment-form");
    commentForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const ta = commentForm.querySelector("textarea");
      const submitBtn = commentForm.querySelector("button");
      submitBtn.disabled = true;
      const ok = await addComment(commentForm.dataset.id, ta.value);
      submitBtn.disabled = false;
      if (ok) ta.value = "";
    });

    els.list.appendChild(li);
  }
}

function initRealtime() {
  const suggestionsRef = ref(db, "suggestions");
  onValue(
    suggestionsRef,
    (snap) => {
      suggestionsCache = snap.val() || {};
      render();
    },
    (err) => {
      console.error(err);
      setStatus(
        els.listStatus,
        `Couldn't load suggestions: ${err.message}`,
        "error",
      );
    },
  );
  els.sort.addEventListener("change", render);
}

function checkConfig() {
  const values = Object.values(firebaseConfig);
  if (values.some((v) => typeof v === "string" && v.includes("REPLACE_ME"))) {
    setStatus(
      els.listStatus,
      "Firebase is not configured yet. See README.md for setup instructions.",
      "error",
    );
    els.submit.disabled = true;
    return false;
  }
  return true;
}

function main() {
  initIdentity();
  if (!checkConfig()) return;
  const app = initializeApp(firebaseConfig);
  db = getDatabase(app);
  initSuggestionForm();
  initRealtime();
}

main();
