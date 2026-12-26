const USE_LIVE_API = true;
const API_ENDPOINT = "https://ilaw-worker.ilaw.workers.dev/generate";
const REQUEST_TIMEOUT_MS = 25000;
const DAILY_LIMIT = 2;

const QUOTA_KEY = "ilaw_daily_quota_v1";
const HISTORY_KEY = "ilaw_history_v1";
const HEADER_KEY = "ilaw_header_v1";
const MAX_HISTORY = 8;

const form = document.getElementById("genForm");
const topicInput = document.getElementById("topicInput");
const generateBtn = document.getElementById("generateBtn");
const resultSection = document.getElementById("resultSection");
const resultMeta = document.getElementById("resultMeta");
const resultContent = document.getElementById("resultContent");
const copyBtn = document.getElementById("copyBtn");
const docBtn = document.getElementById("docBtn");
const printBtn = document.getElementById("printBtn");
const showKeyToggle = document.getElementById("showKeyToggle");
const toggleHeaderBtn = document.getElementById("toggleHeaderBtn");
const headerDrawer = document.getElementById("headerDrawer");
const historySection = document.getElementById("historySection");
const historyList = document.getElementById("historyList");
const clearHistoryBtn = document.getElementById("clearHistoryBtn");

const hdrFields = {
  school: document.getElementById("hdrSchool"),
  teacher: document.getElementById("hdrTeacher"),
  grade: document.getElementById("hdrGrade"),
  quarter: document.getElementById("hdrQuarter"),
};

let lastRenderedTitle = "ILAW_Document";

loadHeaderFields();
renderHistory();
syncQuotaUI();

toggleHeaderBtn.addEventListener("click", () => {
  const isHidden = headerDrawer.classList.toggle("hidden");
  toggleHeaderBtn.setAttribute("aria-expanded", String(!isHidden));
  toggleHeaderBtn.textContent = isHidden
    ? "+ Optional Header (School / Grade / Quarter)"
    : "− Hide Optional Header";
});

Object.values(hdrFields).forEach((input) => {
  input.addEventListener("input", () => {
    localStorage.setItem(HEADER_KEY, JSON.stringify(getHeaderData()));
  });
});

document.querySelectorAll(".chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    topicInput.value = chip.dataset.topic;
    topicInput.focus();
  });
});

showKeyToggle.addEventListener("change", () => {
  resultContent.classList.toggle("hide-teacher", !showKeyToggle.checked);
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const topic = topicInput.value.trim();
  if (!topic) return;

  if (getLocalQuota().used >= DAILY_LIMIT) {
    syncQuotaUI();
    return;
  }

  const docType = document.querySelector('input[name="docType"]:checked').value;
  const mode = document.querySelector('input[name="mode"]:checked').value;
  const header = getHeaderData();

  generateBtn.disabled = true;
  generateBtn.textContent = "Generating...";

  try {
    const payload = USE_LIVE_API
      ? await fetchWithTimeout(API_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ topic, docType, mode }),
        })
      : { mainText: "Preview disabled.", teacherText: "" };

    const nextUsed = typeof payload.used === "number" ? payload.used : getLocalQuota().used + 1;
    setLocalQuota(nextUsed);

    const entry = {
      id: Date.now(),
      topic,
      docType,
      mode,
      header,
      mainText: payload.mainText,
      teacherText: payload.teacherText || "",
    };

    renderEntry(entry);
    saveToHistory(entry);
  } catch (err) {
    resultMeta.textContent = "Error";
    resultContent.innerHTML = `<div class="doc-block">${escapeHtml(
      err.name === "AbortError"
        ? "Request timed out. Please check your connection and try again."
        : err.message || "Something went wrong. Please try again."
    )}</div>`;
    resultSection.classList.remove("hidden");
  } finally {
    syncQuotaUI();
  }
});

copyBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(resultContent.innerText);
    copyBtn.textContent = "Copied";
    setTimeout(() => (copyBtn.textContent = "Copy"), 1500);
  } catch {
    copyBtn.textContent = "Failed";
  }
});

docBtn.addEventListener("click", () => {
  const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${escapeHtml(lastRenderedTitle)}</title></head><body style="font-family: Arial, sans-serif; font-size: 11pt; line-height: 1.5;">${resultContent.innerHTML}</body></html>`;
  const blob = new Blob([html], { type: "application/msword" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${lastRenderedTitle}.doc`;
  a.click();
  URL.revokeObjectURL(url);
});

printBtn.addEventListener("click", () => window.print());

clearHistoryBtn.addEventListener("click", () => {
  localStorage.removeItem(HISTORY_KEY);
  renderHistory();
});

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function getLocalQuota() {
  try {
    const raw = JSON.parse(localStorage.getItem(QUOTA_KEY) || "{}");
    if (raw.day !== todayStr()) return { day: todayStr(), used: 0 };
    return { day: raw.day, used: Number(raw.used) || 0 };
  } catch {
    return { day: todayStr(), used: 0 };
  }
}

function setLocalQuota(used) {
  localStorage.setItem(QUOTA_KEY, JSON.stringify({ day: todayStr(), used }));
}

function syncQuotaUI() {
  const remaining = Math.max(0, DAILY_LIMIT - getLocalQuota().used);
  const exhausted = remaining === 0;
  generateBtn.disabled = exhausted;
  generateBtn.textContent = exhausted ? "Daily limit reached (2/2)" : `Generate (${remaining} left)`;
}

async function fetchWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 429) setLocalQuota(DAILY_LIMIT);
      throw new Error(data.error || "Failed to generate content.");
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function renderEntry(entry) {
  const typeLabel = entry.docType === "dlp" ? "ILAW DLP" : "Activity Sheet";
  const modeLabel = entry.mode === "speed" ? "Speed" : "Generic";
  lastRenderedTitle = `${entry.docType}_${entry.topic.slice(0, 24).replace(/\W+/g, "_")}`;
  resultMeta.textContent = `${typeLabel} • ${modeLabel} mode`;

  const h = entry.header || {};
  const metaRows = [
    h.school ? `<div><strong>School:</strong> ${escapeHtml(h.school)}</div>` : "",
    h.teacher ? `<div><strong>Teacher:</strong> ${escapeHtml(h.teacher)}</div>` : "",
    h.grade ? `<div><strong>Grade/Section:</strong> ${escapeHtml(h.grade)}</div>` : "",
    h.quarter ? `<div><strong>Quarter/Week:</strong> ${escapeHtml(h.quarter)}</div>` : "",
  ].join("");

  const teacherHtml = entry.teacherText
    ? `<div class="doc-block teacher-only"><strong>Teacher Notes / Answer Key</strong>\n${escapeHtml(entry.teacherText)}</div>`
    : "";

  resultContent.innerHTML = `
    <div class="doc-header">
      <h2>${typeLabel}: ${escapeHtml(entry.topic)}</h2>
      ${metaRows ? `<div class="doc-meta-grid">${metaRows}</div>` : ""}
    </div>
    <div class="doc-block">${escapeHtml(entry.mainText)}</div>
    ${teacherHtml}
  `;
  resultContent.classList.toggle("hide-teacher", !showKeyToggle.checked);
  resultSection.classList.remove("hidden");
  resultSection.scrollIntoView({ behavior: "smooth", block: "start" });
}

function getHeaderData() {
  return {
    school: hdrFields.school.value.trim(),
    teacher: hdrFields.teacher.value.trim(),
    grade: hdrFields.grade.value.trim(),
    quarter: hdrFields.quarter.value.trim(),
  };
}

function loadHeaderFields() {
  try {
    const saved = JSON.parse(localStorage.getItem(HEADER_KEY) || "{}");
    Object.keys(hdrFields).forEach((k) => { if (saved[k]) hdrFields[k].value = saved[k]; });
  } catch { /* ignore */ }
}

function saveToHistory(entry) {
  try {
    const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    const next = [entry, ...list.filter((i) => i.topic !== entry.topic || i.docType !== entry.docType)].slice(0, MAX_HISTORY);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    renderHistory();
  } catch { /* ignore */ }
}

function renderHistory() {
  try {
    const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    if (!list.length) { historySection.classList.add("hidden"); return; }
    historyList.innerHTML = "";
    list.forEach((item) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "history-item";
      btn.innerHTML = `<span>${escapeHtml(item.topic)}</span><span class="history-badge">${item.docType.toUpperCase()} • ${item.mode}</span>`;
      btn.addEventListener("click", () => renderEntry(item));
      historyList.appendChild(btn);
    });
    historySection.classList.remove("hidden");
  } catch {
    historySection.classList.add("hidden");
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[m]));
}
