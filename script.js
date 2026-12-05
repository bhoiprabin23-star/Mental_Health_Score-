"use strict";

const API_BASE_URL = "https://mental-health-score-3-tq2g.onrender.com";
const REQUEST_TIMEOUT_MS = 20000;
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * 68; // matches r="68" in index.html
const GAUGE_MAX = 10;

// Field definitions mirror the StudentData Pydantic model.
const FIELDS = {
  age:                     { type: "int",   min: 10, max: 100, label: "Age" },
  gender:                  { type: "str",   label: "Gender" },
  country:                 { type: "str",   label: "Country" },
  academic_level:          { type: "str",   label: "Academic level" },
  most_used_platform:      { type: "str",   label: "Most used platform" },
  purpose_of_use:          { type: "str",   label: "Purpose of use" },
  avg_daily_usage_hours:   { type: "float", min: 0, max: 24, label: "Average daily usage" },
  daily_unlocks:           { type: "int",   min: 0, label: "Daily unlocks" },
  study_hours:             { type: "float", min: 0, max: 24, label: "Study hours" },
  physical_activity_hours: { type: "float", min: 0, max: 24, label: "Physical activity hours" },
  sleep_hours_per_night:   { type: "float", min: 0, max: 24, label: "Sleep hours" },
  stress_level:            { type: "str",   label: "Stress level" },
};

const els = {
  form: document.getElementById("predictForm"),
  alert: document.getElementById("formAlert"),
  submitBtn: document.getElementById("submitBtn"),
  resetBtn: document.getElementById("resetBtn"),
  againBtn: document.getElementById("againBtn"),
  placeholder: document.getElementById("placeholderCard"),
  loading: document.getElementById("loadingCard"),
  result: document.getElementById("resultCard"),
  score: document.getElementById("scoreValue"),
  gauge: document.getElementById("gaugeFill"),
  status: document.getElementById("apiStatus"),
};

/* ---------- Helpers ---------- */

function showOnly(card) {
  [els.placeholder, els.loading, els.result].forEach((c) => (c.hidden = c !== card));
}

function setLoading(isLoading) {
  els.submitBtn.disabled = isLoading;
  els.submitBtn.classList.toggle("is-loading", isLoading);
  els.submitBtn.querySelector(".btn-label").textContent = isLoading ? "Predicting…" : "Predict Score";
}

function fieldWrapper(name) {
  return els.form.querySelector(`.field[data-field="${name}"]`);
}

function setFieldError(name, message) {
  const wrap = fieldWrapper(name);
  if (!wrap) return false;
  wrap.classList.add("invalid");
  wrap.querySelector(".error").textContent = message;
  return true;
}

function clearErrors() {
  els.form.querySelectorAll(".field.invalid").forEach((w) => w.classList.remove("invalid"));
  hideAlert();
}

function showAlert(title, messages = []) {
  const list = messages.length
    ? `<ul>${messages.map((m) => `<li>${escapeHtml(m)}</li>`).join("")}</ul>`
    : "";
  els.alert.innerHTML = `<span>⚠️</span><div><strong>${escapeHtml(title)}</strong>${list}</div>`;
  els.alert.hidden = false;
  els.alert.scrollIntoView({ behavior: "smooth", block: "center" });
}

function hideAlert() {
  els.alert.hidden = true;
  els.alert.innerHTML = "";
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = String(str);
  return div.innerHTML;
}

/* ---------- Validation & payload ---------- */

function buildPayload() {
  const payload = {};
  const errors = {};

  for (const [name, rule] of Object.entries(FIELDS)) {
    const raw = els.form.elements[name].value.trim();

    if (raw === "") {
      errors[name] = `${rule.label} is required.`;
      continue;
    }

    if (rule.type === "str") {
      payload[name] = raw;
      continue;
    }

    const num = Number(raw);
    if (!Number.isFinite(num)) {
      errors[name] = "Enter a valid number.";
    } else if (rule.type === "int" && !Number.isInteger(num)) {
      errors[name] = "Enter a whole number.";
    } else if (rule.min !== undefined && num < rule.min) {
      errors[name] = `Must be at least ${rule.min}.`;
    } else if (rule.max !== undefined && num > rule.max) {
      errors[name] = `Must be at most ${rule.max}.`;
    } else {
      payload[name] = num;
    }
  }

  return { payload, errors };
}

/* ---------- API ---------- */

async function requestPrediction(payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${API_BASE_URL}/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    let data = null;
    try {
      data = await response.json();
    } catch {
      /* non-JSON body (e.g. plain-text 500) */
    }

    if (!response.ok) {
      const err = new Error("Request failed");
      err.status = response.status;
      err.data = data;
      throw err;
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

// Be tolerant of the key name: the backend's response model and the returned
// keyword can differ, so accept either spelling.
function extractScore(data) {
  if (!data || typeof data !== "object") return null;
  const value = data.predict_mental_health_score ?? data.predicted_mental_health_score;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/* ---------- Error handling ---------- */

function handleApiError(err) {
  // Timeout
  if (err.name === "AbortError") {
    showAlert("The request timed out.", ["The server took too long to respond. Please try again."]);
    return;
  }

  // Network error / server down / CORS
  if (!err.status) {
    showAlert("Can't reach the API.", [
      `Make sure the backend is running at ${API_BASE_URL}.`,
      "Command: python -m uvicorn main:app --port 2200 --reload",
    ]);
    return;
  }

  // FastAPI validation errors (422)
  if (err.status === 422 && Array.isArray(err.data?.detail)) {
    const general = [];
    err.data.detail.forEach((item) => {
      const field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : null;
      const msg = item.msg || "Invalid value.";
      if (!(typeof field === "string" && setFieldError(field, msg))) general.push(msg);
    });
    showAlert("Please fix the highlighted fields.", general);
    return;
  }

  // Other HTTP errors
  const detail = typeof err.data?.detail === "string" ? err.data.detail : null;
  if (err.status >= 500) {
    showAlert("The server ran into a problem.", [
      detail || `Status ${err.status}. Check the backend terminal for the traceback.`,
    ]);
  } else {
    showAlert(`Request failed (${err.status}).`, [detail || "Unexpected response from the server."]);
  }
}

/* ---------- Result rendering ---------- */

function animateNumber(el, to, duration = 1200) {
  const start = performance.now();
  function frame(now) {
    const t = Math.min((now - start) / duration, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = (to * eased).toFixed(2);
    if (t < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function renderResult(score) {
  showOnly(els.result);

  els.gauge.style.transition = "none";
  els.gauge.style.strokeDashoffset = GAUGE_CIRCUMFERENCE;
  void els.gauge.getBoundingClientRect(); // restart the transition
  els.gauge.style.transition = "";

  const ratio = Math.min(Math.max(score / GAUGE_MAX, 0), 1);
  requestAnimationFrame(() => {
    els.gauge.style.strokeDashoffset = GAUGE_CIRCUMFERENCE * (1 - ratio);
  });

  animateNumber(els.score, score);
  els.result.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/* ---------- Events ---------- */

els.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearErrors();

  const { payload, errors } = buildPayload();
  const errorKeys = Object.keys(errors);
  if (errorKeys.length) {
    errorKeys.forEach((name) => setFieldError(name, errors[name]));
    fieldWrapper(errorKeys[0]).querySelector("input, select").focus();
    return;
  }

  setLoading(true);
  showOnly(els.loading);

  try {
    const data = await requestPrediction(payload);
    const score = extractScore(data);
    if (score === null) {
      showOnly(els.placeholder);
      showAlert("Unexpected response from the API.", ["The prediction value was missing from the response."]);
      return;
    }
    renderResult(score);
  } catch (err) {
    showOnly(els.placeholder);
    handleApiError(err);
  } finally {
    setLoading(false);
  }
});

// Clear a field's error as soon as the user edits it
els.form.addEventListener("input", (e) => {
  const wrap = e.target.closest(".field");
  if (wrap) wrap.classList.remove("invalid");
});

els.resetBtn.addEventListener("click", () => {
  els.form.reset();
  clearErrors();
  showOnly(els.placeholder);
});

els.againBtn.addEventListener("click", () => {
  showOnly(els.placeholder);
  els.form.scrollIntoView({ behavior: "smooth", block: "start" });
});

/* ---------- API health indicator ---------- */

async function checkApi() {
  try {
    const res = await fetch(`${API_BASE_URL}/`, { method: "GET" });
    const online = res.ok;
    els.status.className = `status ${online ? "online" : "offline"}`;
    els.status.innerHTML = `<i></i> API ${online ? "online" : "error"}`;
  } catch {
    els.status.className = "status offline";
    els.status.innerHTML = "<i></i> API offline";
  }
}

checkApi();
setInterval(checkApi, 15000);
