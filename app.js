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
      "Enter your name above before suggesting or voting.",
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
        votes: { [encodeNameKey(name)]: true },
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

async function toggleVote(suggestionId) {
  const name = requireName();
  if (!name) return;
  const key = encodeNameKey(name);
  const suggestionRef = ref(db, `suggestions/${suggestionId}`);

  try {
    await runTransaction(suggestionRef, (current) => {
      if (current === null) return current;
      const votes = current.votes || {};
      if (votes[key]) {
        delete votes[key];
      } else {
        votes[key] = true;
      }
      current.votes = votes;
      current.voteCount = Object.keys(votes).length;
      return current;
    });
  } catch (err) {
    console.error(err);
    setStatus(els.listStatus, `Vote failed: ${err.message}`, "error");
  }
}

function getSortedSuggestions() {
  const entries = Object.entries(suggestionsCache).map(([id, s]) => ({
    id,
    ...s,
  }));
  const mode = els.sort.value;
  if (mode === "newest") {
    entries.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } else if (mode === "oldest") {
    entries.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  } else {
    entries.sort((a, b) => {
      const diff = (b.voteCount || 0) - (a.voteCount || 0);
      if (diff !== 0) return diff;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
  }
  return entries;
}

function render() {
  const items = getSortedSuggestions();
  els.list.innerHTML = "";

  if (items.length === 0) {
    setStatus(els.listStatus, "No suggestions yet. Be the first!");
    return;
  }
  setStatus(els.listStatus, `${items.length} suggestion${items.length === 1 ? "" : "s"}.`);

  const myKey = encodeNameKey(sanitizeName(els.playerName.value || getStoredName()));

  for (const item of items) {
    const li = document.createElement("li");
    li.className = "suggestion";

    const voteCount = item.voteCount || 0;
    const hasVoted = !!(item.votes && myKey && item.votes[myKey]);

    li.innerHTML = `
      <div class="vote">
        <button class="vote-btn ${hasVoted ? "voted" : ""}" data-id="${item.id}" type="button" aria-label="${hasVoted ? "Remove vote" : "Vote up"}">
          ${hasVoted ? "✓" : "▲"}
        </button>
        <div class="vote-count">${voteCount}</div>
        <div class="vote-label">vote${voteCount === 1 ? "" : "s"}</div>
      </div>
      <div class="suggestion-body">
        <h3>${escapeHtml(item.name || "Untitled")}</h3>
        <p class="meta">
          Suggested by <strong>${escapeHtml(item.suggestedBy || "anonymous")}</strong>
          ${item.createdAt ? ` · ${escapeHtml(formatDate(item.createdAt))}` : ""}
        </p>
        <p class="description">${escapeHtml(item.description || "")}</p>
        <p><a href="${escapeHtml(item.link || "#")}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.link || "")}</a></p>
      </div>
    `;

    li.querySelector(".vote-btn").addEventListener("click", () => {
      toggleVote(item.id);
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
