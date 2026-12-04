var panelTransitionTimer = null, panelTransitionId = 0;
function cancelPanelTransition() {
  if (panelTransitionTimer !== null) {
    window.clearTimeout(panelTransitionTimer);
    panelTransitionTimer = null;
  }
  panelTransitionId++;
  document.querySelectorAll('[role="tabpanel"].panel-leaving, [role="tabpanel"].panel-entering')
    .forEach(function (panel) {
      panel.classList.remove("panel-leaving", "panel-entering");
    });
}

function transitionPanels(update) {
  cancelPanelTransition();
  var reduceMotion = document.visibilityState === "hidden" ||
    (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var current = document.querySelector('[role="tabpanel"]:not([hidden])');
  var transitionId = ++panelTransitionId;
  if (reduceMotion || !current) {
    if (current) current.classList.remove("panel-leaving", "panel-entering");
    update();
    return;
  }
  if (typeof document.startViewTransition === "function") {
    document.startViewTransition(update);
    return;
  }
  current.classList.remove("panel-leaving", "panel-entering");
  void current.offsetWidth;
  current.classList.add("panel-leaving");
  panelTransitionTimer = window.setTimeout(function () {
    panelTransitionTimer = null;
    current.classList.remove("panel-leaving");
    update();
    var next = document.querySelector('[role="tabpanel"]:not([hidden])');
    if (!next) return;
    next.classList.add("panel-entering");
    window.requestAnimationFrame(function () {
      window.requestAnimationFrame(function () {
        if (transitionId === panelTransitionId) next.classList.remove("panel-entering");
      });
    });
  }, 380);
}

(function () {
  var $ = function (id) { return document.getElementById(id); };
  var ZONES = [
    ["Recovery", 0.5, 0.59], ["Easy", 0.59, 0.74], ["Marathon", 0.75, 0.84],
    ["Threshold", 0.83, 0.88], ["Interval", 0.95, 1], ["Repetition", 1.05, 1.2]
  ];
  var DIST = [[3, "3 km"], [5, "5 km"], [10, "10 km"], [21, "21 km"], [42, "42 km"]];
  var SAVED_RESULTS_KEY = "cr_saved_race_results", MAX_SAVED_RESULTS = 10, latestResult = null;

  function mmss(t) {
    var m = Math.floor(t / 60), s = t % 60;
    return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  }
  function hms(t) {
    t = Math.round(t);
    var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
  }
  function vdot(km, sec) {
    var min = sec / 60, v = km * 1000 / min;
    var cost = -4.6 + 0.182258 * v + 0.000104 * v * v;
    var adj = 0.8 + 0.1894393 * Math.exp(-0.012778 * min) + 0.2989558 * Math.exp(-0.1932605 * min);
    var r = cost / adj;
    return isFinite(r) && r > 0 ? r : null;
  }
  function secPerKm(vd, k) {
    var c = -4.6 - vd * k, a = 0.000104, b = 0.182258, d = b * b - 4 * a * c;
    if (d < 0) return null;
    var v = (-b + Math.sqrt(d)) / (2 * a);
    return v > 0 && isFinite(v) ? Math.round(60000 / v) : null;
  }
  function show(id, on) { $(id).hidden = !on; }
  function clearCalcErrors() {
    ["distanceError", "customError", "hoursError", "minutesError", "secondsError", "timeError"].forEach(function (id) {
      $(id).textContent = "";
      show(id, false);
    });
    ["distanceOptions", "custom", "h", "m", "s"].forEach(function (id) {
      $(id).removeAttribute("aria-invalid");
    });
    document.querySelectorAll('input[name="distance"]').forEach(function (input) {
      input.removeAttribute("aria-invalid");
    });
  }
  function fail(msg, controlId, errorId) {
    var control = $(controlId), error = $(errorId);
    latestResult = null;
    control.setAttribute("aria-invalid", "true");
    error.textContent = msg;
    show(errorId, true);
    ["result", "splits", "preds", "zones"].forEach(function (i) { show(i, false); });
    if (controlId === "distanceOptions") {
      var firstDistance = document.querySelector('input[name="distance"]');
      document.querySelectorAll('input[name="distance"]').forEach(function (input) {
        input.setAttribute("aria-invalid", "true");
      });
      if (firstDistance) firstDistance.focus();
    } else {
      control.focus();
    }
  }
  function scrollToResult() {
    var reduceMotion = window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    $("result").scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  }
  function setResultStatus(text) {
    $("resultStatus").textContent = text;
    show("resultStatus", !!text);
  }
  function setSavedStatus(text) {
    $("savedStatus").textContent = text;
    show("savedStatus", !!text);
  }
  function isSavedResult(item) {
    return item && typeof item.id === "string" && typeof item.km === "number" &&
      isFinite(item.km) && item.km > 0 && typeof item.totalSeconds === "number" &&
      isFinite(item.totalSeconds) && item.totalSeconds > 0 && typeof item.savedAt === "number" &&
      isFinite(item.savedAt);
  }
  function paceDeltaText(seconds) {
    var value = Math.abs(Math.round(seconds)), minutes = Math.floor(value / 60), remaining = value % 60;
    return (minutes ? minutes + " min " : "") + remaining + " sec/km";
  }
  function loadSavedResults() {
    try {
      var raw = window.localStorage.getItem(SAVED_RESULTS_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error("Saved results must be a list.");
      var valid = parsed.filter(isSavedResult);
      if (valid.length !== parsed.length) setSavedStatus("Some saved results could not be loaded.");
      return valid.slice(0, MAX_SAVED_RESULTS);
    } catch (error) {
      setSavedStatus("Saved results could not be loaded. Check this browser's storage settings.");
      return [];
    }
  }
  var savedResults = loadSavedResults();
  function persistSavedResults(next) {
    try {
      window.localStorage.setItem(SAVED_RESULTS_KEY, JSON.stringify(next));
      savedResults = next;
      return true;
    } catch (error) {
      return false;
    }
  }
  function renderSavedProgress() {
    var list = $("savedProgressList"), groups = Object.create(null);
    list.innerHTML = "";
    savedResults.forEach(function (record) {
      var key = record.km.toFixed(2);
      if (!groups[key]) groups[key] = [];
      groups[key].push(record);
    });
    Object.keys(groups).sort(function (a, b) { return Number(a) - Number(b); }).forEach(function (distance) {
      var records = groups[distance].slice().sort(function (a, b) { return a.savedAt - b.savedAt; });
      var first = records[0], latest = records[records.length - 1], best = records.reduce(function (current, record) {
        return record.totalSeconds < current.totalSeconds ? record : current;
      }, records[0]);
      var card = document.createElement("article"), heading = document.createElement("div");
      var title = document.createElement("h4"), count = document.createElement("span");
      var metrics = document.createElement("div"), latestMetric = document.createElement("div");
      var bestMetric = document.createElement("div"), trend = document.createElement("p");
      var latestLabel = document.createElement("span"), latestTime = document.createElement("strong");
      var latestPace = document.createElement("small"), latestDate = document.createElement("small");
      var bestLabel = document.createElement("span"), bestTime = document.createElement("strong");
      var bestPace = document.createElement("small"), bestDate = document.createElement("small");
      card.className = "saved-progress-card";
      heading.className = "saved-progress-card-heading";
      title.textContent = distance + " km";
      count.textContent = records.length + (records.length === 1 ? " result" : " results");
      count.className = "saved-progress-count";
      heading.appendChild(title);
      heading.appendChild(count);
      metrics.className = "saved-progress-metrics";
      latestLabel.textContent = "Latest";
      latestTime.textContent = hms(latest.totalSeconds);
      latestPace.textContent = mmss(Math.round(latest.totalSeconds / latest.km)) + " min/km";
      latestDate.textContent = new Date(latest.savedAt).toLocaleDateString();
      latestMetric.appendChild(latestLabel);
      latestMetric.appendChild(latestTime);
      latestMetric.appendChild(latestPace);
      latestMetric.appendChild(latestDate);
      bestLabel.textContent = "Personal best";
      bestTime.textContent = hms(best.totalSeconds);
      bestPace.textContent = mmss(Math.round(best.totalSeconds / best.km)) + " min/km";
      bestDate.textContent = new Date(best.savedAt).toLocaleDateString();
      bestMetric.appendChild(bestLabel);
      bestMetric.appendChild(bestTime);
      bestMetric.appendChild(bestPace);
      bestMetric.appendChild(bestDate);
      metrics.appendChild(latestMetric);
      metrics.appendChild(bestMetric);
      trend.className = "saved-progress-trend";
      if (records.length < 2) {
        trend.textContent = "Save another result at this distance to track progress.";
      } else {
        var paceChange = latest.totalSeconds / latest.km - first.totalSeconds / first.km;
        if (Math.abs(paceChange) < 1) {
          trend.classList.add("is-steady");
          trend.textContent = "Pace is about the same as your first saved result.";
        } else if (paceChange < 0) {
          trend.classList.add("is-improving");
          trend.textContent = "Improved by " + paceDeltaText(paceChange) + " since your first saved result.";
        } else {
          trend.classList.add("is-slower");
          trend.textContent = "Currently " + paceDeltaText(paceChange) + " slower than your first saved result.";
        }
      }
      card.appendChild(heading);
      card.appendChild(metrics);
      card.appendChild(trend);
      list.appendChild(card);
    });
  }
  function renderSavedResults() {
    var list = $("savedResultList");
    list.innerHTML = "";
    savedResults.forEach(function (record) {
      var item = document.createElement("li"), details = document.createElement("div");
      var distance = (+record.km.toFixed(2)) + " km";
      var pace = mmss(Math.round(record.totalSeconds / record.km));
      var estimate = vdot(record.km, record.totalSeconds);
      var summary = document.createElement("p"), date = document.createElement("p");
      var remove = document.createElement("button");
      item.className = "saved-result-item";
      summary.className = "saved-result-details";
      summary.textContent = distance + " · " + hms(record.totalSeconds) + " · " + pace + " min/km" +
        (estimate ? " · VDOT " + estimate.toFixed(1) : "");
      date.className = "saved-result-date";
      date.textContent = "Saved " + new Date(record.savedAt).toLocaleDateString();
      details.appendChild(summary);
      details.appendChild(date);
      remove.className = "saved-result-remove";
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", "Remove saved result: " + distance + " in " + hms(record.totalSeconds));
      remove.addEventListener("click", function () {
        var next = savedResults.filter(function (saved) { return saved.id !== record.id; });
        if (!persistSavedResults(next)) {
          setSavedStatus("Could not remove this result. Check this browser's storage settings.");
          return;
        }
        renderSavedResults();
        setSavedStatus("Saved result removed.");
      });
      item.appendChild(details);
      item.appendChild(remove);
      list.appendChild(item);
    });
    renderSavedProgress();
    show("savedResults", savedResults.length > 0);
  }
  renderSavedResults();
  window.addEventListener("storage", function (event) {
    if (event.key !== SAVED_RESULTS_KEY) return;
    savedResults = loadSavedResults();
    renderSavedResults();
  });
  function shareText(result) {
    var lines = [
      "Race pace estimate",
      "Distance: " + (+result.km.toFixed(2)) + " km",
      "Finish time: " + hms(result.totalSeconds),
      "Average pace: " + mmss(result.pace) + " min/km"
    ];
    if (result.vdot) lines.push("Estimated VDOT: " + result.vdot.toFixed(1));
    lines.push("Race predictions and training paces are estimates, not guarantees.");
    return lines.join("\n");
  }
  function showShareFallback(text) {
    var fallback = $("shareFallback");
    fallback.value = text;
    show("shareFallback", true);
    setResultStatus("Select and copy the result text to share it.");
    fallback.focus();
    fallback.select();
  }
  function renderSplits() {
    if (!latestResult) return;
    var distance = latestResult.km, targetSeconds = latestResult.totalSeconds;
    var negative = $("splitStrategy").value === "negative";
    var segmentCount = Math.ceil(distance), elapsed = 0, rows = $("splitRows");
    rows.innerHTML = "";
    $("splitSummary").textContent = (negative
      ? "Start slightly slower and gradually increase pace."
      : "Spread the target time evenly across the distance.") +
      " Splits add up to " + hms(targetSeconds) + " for " +
      (+distance.toFixed(2)) + " km.";
    for (var i = 0; i < segmentCount; i++) {
      var segmentDistance = Math.min(1, distance - i);
      var midpoint = (i + segmentDistance / 2) / distance;
      var paceFactor = negative ? 1 + 0.04 * (1 - 2 * midpoint) : 1;
      var exactSplit = targetSeconds * segmentDistance / distance * paceFactor;
      var splitSeconds = i === segmentCount - 1 ? targetSeconds - elapsed : Math.round(exactSplit);
      elapsed += splitSeconds;
      var endpoint = +Math.min(i + 1, distance).toFixed(2);
      var row = document.createElement("tr");
      var distanceCell = document.createElement("th");
      var splitCell = document.createElement("td");
      var cumulativeCell = document.createElement("td");
      distanceCell.scope = "row";
      distanceCell.textContent = endpoint + " km";
      splitCell.textContent = mmss(splitSeconds);
      cumulativeCell.textContent = hms(elapsed);
      row.appendChild(distanceCell);
      row.appendChild(splitCell);
      row.appendChild(cumulativeCell);
      rows.appendChild(row);
    }
  }
  $("splitStrategy").addEventListener("change", renderSplits);
  $("saveResult").addEventListener("click", function () {
    if (!latestResult) return;
    if (savedResults.some(function (saved) {
      return saved.km === latestResult.km && saved.totalSeconds === latestResult.totalSeconds;
    })) {
      setResultStatus("This result is already saved.");
      return;
    }
    var record = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      km: latestResult.km,
      totalSeconds: latestResult.totalSeconds,
      vdot: latestResult.vdot,
      savedAt: Date.now()
    };
    var next = [record].concat(savedResults).slice(0, MAX_SAVED_RESULTS);
    if (!persistSavedResults(next)) {
      setResultStatus("Could not save this result. Check this browser's storage settings.");
      return;
    }
    renderSavedResults();
    setResultStatus("Result saved on this device.");
  });
  $("shareResult").addEventListener("click", function () {
    if (!latestResult) return;
    var text = shareText(latestResult);
    if (typeof navigator.share === "function") {
      try {
        navigator.share({ title: "Race pace estimate", text: text }).then(function () {
          setResultStatus("Result shared.");
        }, function (error) {
          if (error && error.name === "AbortError") {
            setResultStatus("Sharing cancelled.");
            return;
          }
          showShareFallback(text);
        });
      } catch (error) {
        showShareFallback(text);
      }
      return;
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        navigator.clipboard.writeText(text).then(function () {
          setResultStatus("Result copied. Paste it into a message to share.");
        }, function () {
          showShareFallback(text);
        });
      } catch (error) {
        showShareFallback(text);
      }
      return;
    }
    showShareFallback(text);
  });

  document.querySelectorAll('input[name="distance"]').forEach(function (input) {
    input.addEventListener("change", function () {
      var c = this.value === "custom";
      $("distanceOptions").removeAttribute("aria-invalid");
      document.querySelectorAll('input[name="distance"]').forEach(function (distanceInput) {
        distanceInput.removeAttribute("aria-invalid");
      });
      $("distanceError").textContent = "";
      show("distanceError", false);
      $("customError").textContent = "";
      show("customError", false);
      $("custom").removeAttribute("aria-invalid");
      show("customField", c);
      if (c) $("custom").focus();
    });
  });


  $("form").addEventListener("submit", function (e) {
    e.preventDefault();
    if (hasUnsavedPlan()) {
      var calculatorForm = e.currentTarget;
      runWithPlanNavigation(function () { calculatorForm.requestSubmit(); });
      return;
    }
    clearCalcErrors();
    var selectedDistance = document.querySelector('input[name="distance"]:checked');
    var sel = selectedDistance ? selectedDistance.value : "";
    var km = sel === "custom" ? parseFloat($("custom").value) : parseFloat(sel);
    if (!sel) return fail("Choose a race distance.", "distanceOptions", "distanceError");
    if (!(km >= 0.01 && km <= 200)) return fail("Enter a distance between 0.01 and 200 km.", "custom", "customError");
    var h = Number($("h").value || 0), m = Number($("m").value || 0), s = Number($("s").value || 0);
    if (!Number.isInteger(h) || h < 0) return fail("Enter a whole number of zero or more hours.", "h", "hoursError");
    if (!Number.isInteger(m) || m < 0) return fail("Enter a whole number of zero or more minutes.", "m", "minutesError");
    if (m > 59) return fail("Minutes must be between 0 and 59.", "m", "minutesError");
    if (!Number.isInteger(s) || s < 0) return fail("Enter a whole number of zero or more seconds.", "s", "secondsError");
    if (s > 59) return fail("Seconds must be between 0 and 59.", "s", "secondsError");
    var total = h * 3600 + m * 60 + s;
    if (total <= 0) return fail("Enter a finish time greater than zero.", "h", "timeError");

    var pace = Math.round(total / km);
    var vd = vdot(km, total);
    latestResult = { km: km, totalSeconds: total, pace: pace, vdot: vd };
    setResultStatus("");
    $("shareFallback").value = "";
    show("shareFallback", false);
    $("paceVal").textContent = mmss(pace);
    $("resultDistance").textContent = (+km.toFixed(2)) + " km";
    $("resultFinishTime").textContent = hms(total);
    if (vd) {
      $("vdotVal").textContent = vd.toFixed(1);
      show("vdotResult", true);
    } else {
      show("vdotResult", false);
    }
    show("result", true);
    renderSplits();
    show("splits", true);
    $("preds").open = false;
    $("zones").open = false;

    var grid = $("predGrid"); grid.innerHTML = "";
    DIST.forEach(function (d) {
      var t = total * Math.pow(d[0] / km, 1.06);
      var cell = document.createElement("div");
      cell.className = "cell" + (d[0] === km ? " cur" : "");
      var h3 = document.createElement("h3"), p = document.createElement("p");
      h3.textContent = d[1] + (d[0] === km ? " · Target distance" : ""); p.textContent = hms(t);
      cell.appendChild(h3); cell.appendChild(p); grid.appendChild(cell);
    });
    show("preds", true);

    var zg = $("zoneGrid"); zg.innerHTML = "";
    last = vd ? { km: km, total: total, vd: vd } : null;
    /* sync the plan goal distance with the calculator choice (still changeable) */
    var pg = $("pGoal");
    if (sel === "custom") { pg.value = "custom"; show("pCustomField", true); $("pCustom").value = +km.toFixed(2); }
    else { pg.value = sel; show("pCustomField", false); $("pCustom").value = ""; }
    recommend();
    show("planOut", false);
    hidePlanDownloads();
    if (!vd) { show("zones", false); ready(); scrollToResult(); return; }
    ZONES.forEach(function (z) {
      var slow = secPerKm(vd, z[1]), fast = secPerKm(vd, z[2]);
      if (!slow || !fast) return;
      var cell = document.createElement("div"); cell.className = "cell";
      var h3 = document.createElement("h3"), p = document.createElement("p");
      h3.textContent = z[0]; p.textContent = mmss(slow) + " \u2013 " + mmss(fast);
      cell.appendChild(h3); cell.appendChild(p); zg.appendChild(cell);
    });
    show("zones", true);
    ready();
    scrollToResult();
  });

  /* ---------- Training plan ---------- */
  var last = null, cur = null, planFileUrls = [], currentPlan = null, memberSaveEnabled = false;
  var currentPlanSaved = false, pendingPlanNavigation = null;
  function hasUnsavedPlan() {
    return !!(currentPlan && memberSaveEnabled && !currentPlanSaved);
  }
  function updateSaveButton() {
    var button = $("saveProgress");
    button.textContent = currentPlanSaved ? "Saved to my progress" : "Save to my progress";
    button.disabled = currentPlanSaved;
  }
  function saveCurrentPlan() {
    if (!currentPlan || !memberSaveEnabled) return false;
    var detail = { plan: currentPlan, saved: false };
    window.dispatchEvent(new CustomEvent("cr:save-progress", { detail: detail }));
    if (detail.saved) {
      currentPlanSaved = true;
      updateSaveButton();
      return true;
    }
    return false;
  }
  function runWithPlanNavigation(action) {
    if (!hasUnsavedPlan()) {
      action();
      return;
    }
    pendingPlanNavigation = action;
    $("planSaveDialogError").hidden = true;
    $("planSaveDialogError").textContent = "";
    $("planSaveDialog").showModal();
  }
  function finishPlanNavigation(discard) {
    if (discard) {
      currentPlan = null;
      currentPlanSaved = false;
      show("planOut", false);
      hidePlanDownloads();
    }
    var action = pendingPlanNavigation;
    pendingPlanNavigation = null;
    $("planSaveDialog").close();
    if (action) action();
  }
  function hidePlanDownloads() {
    currentPlan = null;
    currentPlanSaved = false;
    $("downloadOptions").hidden = true;
    ["downloadPlan", "downloadImage", "downloadWord"].forEach(function (id) {
      $(id).removeAttribute("href");
    });
    $("saveProgress").hidden = true;
    updateSaveButton();
    $("progressSaveStatus").textContent = "";
    $("progressSaveStatus").hidden = true;
    $("downloadImage").textContent = "Preparing image...";
    $("downloadImage").setAttribute("aria-disabled", "true");
    $("downloadErr").textContent = "";
    show("downloadErr", false);
    planFileUrls.forEach(function (url) { URL.revokeObjectURL(url); });
    planFileUrls = [];
  }
  window.addEventListener("cr:member-state", function (event) {
    memberSaveEnabled = !!(event.detail && event.detail.isMember);
    $("saveProgress").hidden = !memberSaveEnabled || !currentPlan;
  });
  window.addEventListener("cr:progress-saved", function (event) {
    $("progressSaveStatus").textContent = event.detail && event.detail.message || "Progress update could not be saved.";
    $("progressSaveStatus").hidden = false;
  });
  $("saveProgress").addEventListener("click", function () {
    saveCurrentPlan();
  });
  $("savePlanAndContinue").addEventListener("click", function () {
    if (!saveCurrentPlan()) {
      $("planSaveDialogError").textContent = $("progressSaveStatus").textContent || "Could not save your plan. Try again.";
      $("planSaveDialogError").hidden = false;
      return;
    }
    finishPlanNavigation(false);
  });
  $("leavePlanWithoutSaving").addEventListener("click", function () { finishPlanNavigation(true); });
  $("stayOnPlan").addEventListener("click", function () {
    pendingPlanNavigation = null;
    $("planSaveDialog").close();
    $("tabPlan").focus();
  });
  $("planSaveDialog").addEventListener("cancel", function () { pendingPlanNavigation = null; });
  window.addEventListener("cr:request-plan-navigation", function (event) {
    var action = event.detail && event.detail.continue;
    if (typeof action === "function") runWithPlanNavigation(action);
  });
  window.addEventListener("beforeunload", function (event) {
    if (!hasUnsavedPlan()) return;
    event.preventDefault();
    event.returnValue = "";
  });
  window.addEventListener("pagehide", function () {
    if (hasUnsavedPlan()) saveCurrentPlan();
  });
  function addDownload(id, blob, filename) {
    var url = URL.createObjectURL(blob);
    planFileUrls.push(url);
    var link = $(id);
    link.href = url;
    link.download = filename;
  }
  function planImage(text, title, done) {
    var canvas = document.createElement("canvas"), width = 1000, padding = 48, lineHeight = 22;
    canvas.width = width;
    var ctx = canvas.getContext("2d");
    if (!ctx || typeof canvas.toBlob !== "function") return done(null);
    ctx.font = "15px Arial";
    var lines = [];
    text.slice(title.length).replace(/^\s+/, "").split(/\r?\n/).forEach(function (line) {
      if (!line) { lines.push(""); return; }
      var current = "";
      line.split(/\s+/).forEach(function (word) {
        var candidate = current ? current + " " + word : word;
        if (current && ctx.measureText(candidate).width > width - padding * 2) {
          lines.push(current);
          current = word;
        } else current = candidate;
      });
      lines.push(current);
    });
    canvas.height = padding * 2 + 54 + lines.length * lineHeight;
    if (canvas.height > 16000) return done(null);
    ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#17232d";
    ctx.font = "bold 28px Arial";
    ctx.fillText(title, padding, padding + 30);
    ctx.font = "15px Arial";
    ctx.fillStyle = "#222";
    var y = padding + 62;
    lines.forEach(function (line) {
      if (line) ctx.fillText(line, padding, y);
      y += lineHeight;
    });
    canvas.toBlob(done, "image/png");
  }
  function rtfEscape(text) {
    return text.replace(/\r\n?/g, "\n")
      .replace(/[\\{}]/g, function (ch) { return "\\" + ch; })
      .replace(/[^\x20-\x7e\n\t]/g, function (ch) {
        var code = ch.charCodeAt(0);
        return "\\u" + (code > 32767 ? code - 65536 : code) + "?";
      })
      .replace(/\n/g, "\\par\n")
      .replace(/\t/g, "\\tab ");
  }
  function wordDocument(title, text) {
    var sections = ["PLAN OVERVIEW", "PLAN NOTE", "RACE TIME ESTIMATE", "WEEK-BY-WEEK PLAN", "TRAINING NOTES"];
    var body = text.split(/\r?\n/).map(function (line) {
      if (!line) return "\\par\n";
      if (line === title) return "\\fs36\\b " + rtfEscape(line) + "\\b0\\fs22\\par\n";
      if (sections.indexOf(line) > -1) return "\\par\\sb180\\fs26\\b " + rtfEscape(line) + "\\b0\\fs22\\par\n";
      if (/^Week \d+(?: \([^)]*\))? - /.test(line)) return "\\par\\sb120\\fs24\\b " + rtfEscape(line) + "\\b0\\fs22\\par\n";
      if (/^  [^\s]/.test(line)) return "\\li240\\b " + rtfEscape(line.trim()) + "\\b0\\li0\\par\n";
      if (/^    /.test(line)) return "\\li480 " + rtfEscape(line.trim()) + "\\li0\\par\n";
      return rtfEscape(line) + "\\par\n";
    }).join("");
    return "{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}\\viewkind4\\uc1\\f0\\fs22 " + body + "}";
  }
  function view(v) {
    var views = { calc: "viewCalc", plan: "viewPlan", profile: "viewProfile", singlet: "viewSinglet" };
    var tabs = { calc: "tabCalc", plan: "tabPlan", profile: "tabProfile", singlet: "tabSinglet" };
    var heroContent = {
      calc: {
        title: "Race Pace Calculator",
        lead: "Turn any race result into your average pace, equivalent race times, training zones and a week-by-week plan."
      },
      plan: {
        title: "Training Plan Generator",
        lead: "Build a week-by-week running plan from your race time, goal distance and available training days."
      },
      singlet: {
        title: "Team Singlet Designs",
        lead: "Explore the Constant Running team singlets and the latest designs shared by the admin."
      }
    };
    if (!views[v] || !tabs[v]) return;
    if (!$(views[v]).hidden) {
      cancelPanelTransition();
      return;
    }
    runWithPlanNavigation(function () {
      transitionPanels(function () {
        ["viewCalc", "viewPlan", "viewTeam", "viewSinglet", "viewProfile"].forEach(function (id) {
          $(id).hidden = id !== views[v];
        });
        ["tabCalc", "tabPlan", "tabTeam", "tabSinglet", "tabProfile"].forEach(function (id) {
          var selected = id === tabs[v];
          $(id).setAttribute("aria-selected", String(selected));
          $(id).tabIndex = selected ? 0 : -1;
        });
        document.body.classList.remove("team-view");
        document.body.classList.toggle("profile-view", v === "profile");
        document.body.classList.remove("admin-mode");
        $("heroFeatures").hidden = v === "singlet";
        if (heroContent[v]) {
          $("heroTitle").textContent = heroContent[v].title;
          $("heroLead").textContent = heroContent[v].lead;
        }
        window.scrollTo(0, 0);
      });
    });
  }
  function ready() {
    show("gate", false); show("planForm", true);
    var o = $("pBase").options[0];
    if (last) { o.disabled = false; $("pBase").value = "calc"; }
    else { o.disabled = true; $("pBase").value = "custom"; }
    toggleBase();
  }
  function toggleBase() {
    var c = $("pBase").value === "custom";
    show("pBaseCustom", c);
    $("pBaseNote").textContent = c
      ? (last ? "Enter a recent race or hard time-trial result to set your paces." : "Enter a recent race or hard time-trial result, or calculate your pace first to use it here.")
      : "Using " + fmt(last.km) + " in " + hms(last.total) + " (" + mmss(Math.round(last.total / last.km)) + " min/km) from your pace calculator.";
  }
  $("pBase").addEventListener("change", toggleBase);
  $("pbDist").addEventListener("change", function () { show("pbCustomField", this.value === "custom"); });
  $("tabCalc").addEventListener("click", function () { view("calc"); });
  $("tabPlan").addEventListener("click", function () { view("plan"); });
  $("tabProfile").addEventListener("click", function () { view("profile"); });
  $("tabSinglet").addEventListener("click", function () { view("singlet"); });
  $("toPlan").addEventListener("click", function () { view("plan"); });
  $("toCalc").addEventListener("click", function () { view("calc"); });
  $("downloadPdf").addEventListener("click", function () { window.print(); });
  var DAYS = [["monday", "Monday"], ["tuesday", "Tuesday"], ["wednesday", "Wednesday"], ["thursday", "Thursday"], ["friday", "Friday"], ["saturday", "Saturday"], ["sunday", "Sunday"]];
  var ORDER = {
    3: ["interval", "easy", "long"],
    4: ["easy", "interval", "recovery", "long"],
    5: ["easy", "interval", "recovery", "easy", "long"],
    6: ["recovery", "easy", "interval", "recovery", "easy", "long"]
  };
  DAYS.forEach(function (d) {
    var l = document.createElement("label"), i = document.createElement("input"), sp = document.createElement("span");
    i.type = "checkbox"; i.value = d[0]; sp.textContent = d[1];
    l.appendChild(i); l.appendChild(sp); $("pDays").appendChild(l);
  });
  $("pGoal").addEventListener("change", function () {
    var c = this.value === "custom"; show("pCustomField", c); if (c) $("pCustom").focus();
    recommend();
  });
  var userSelectedWeeks = false;
  var manualWeeks = $("pWeeks").value;
  $("pWeeks").addEventListener("change", function () {
    userSelectedWeeks = true;
    manualWeeks = this.value;
  });
  $("pCustom").addEventListener("input", recommend);
  function recWeeks(km) { return guide(km)[0]; }
  function planDateValue(date) {
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" +
      String(date.getDate()).padStart(2, "0");
  }
  function planDateLabel(date, options) {
    return date.toLocaleDateString(undefined, options || { month: "short", day: "numeric", year: "numeric" });
  }
  function planDateOnly(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    var parts = value.split("-").map(Number), date = new Date(parts[0], parts[1] - 1, parts[2]);
    return date.getFullYear() === parts[0] && date.getMonth() === parts[1] - 1 && date.getDate() === parts[2]
      ? date : null;
  }
  function planDayNumber(date) {
    return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
  }
  function planMonday(date) {
    var monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
    return monday;
  }
  function getRacePlanWindow(value) {
    var raceDate = planDateOnly(value), today = new Date();
    today.setHours(0, 0, 0, 0);
    if (!raceDate || planDayNumber(raceDate) < planDayNumber(today)) return null;
    var currentMonday = planMonday(today), raceMonday = planMonday(raceDate);
    var totalWeeks = Math.floor((planDayNumber(raceMonday) - planDayNumber(currentMonday)) / 7) + 1;
    var weeks = Math.min(totalWeeks, 20), startMonday = currentMonday;
    if (totalWeeks > 20) {
      startMonday = new Date(raceMonday.getTime());
      startMonday.setDate(startMonday.getDate() - 7 * (weeks - 1));
    }
    return {
      raceDate: raceDate,
      startMonday: startMonday,
      weeks: weeks,
      beyondPlanWindow: totalWeeks > 20,
      todayDay: planDayNumber(today)
    };
  }
  function syncRaceDatePlanLength() {
    var raceDateValue = $("pRaceDate").value, weekSelect = $("pWeeks");
    Array.prototype.slice.call(weekSelect.options).forEach(function (option) {
      if (option.getAttribute("data-race-date-weeks") === "true") option.remove();
    });
    weekSelect.disabled = false;
    if (!raceDateValue) {
      weekSelect.value = manualWeeks;
      $("pRaceDateHint").textContent = "Add your event date to schedule training weeks and race day around it.";
      return;
    }
    var windowToRace = getRacePlanWindow(raceDateValue);
    if (!windowToRace) {
      weekSelect.value = manualWeeks;
      $("pRaceDateHint").textContent = "Choose today or a future race date.";
      return;
    }
    var weeksValue = String(windowToRace.weeks), option = Array.prototype.filter.call(weekSelect.options, function (item) {
      return item.value === weeksValue;
    })[0];
    if (!option) {
      option = document.createElement("option");
      option.value = weeksValue;
      option.setAttribute("data-race-date-weeks", "true");
      weekSelect.appendChild(option);
    }
    option.textContent = windowToRace.weeks + (windowToRace.weeks === 1 ? " week to race" : " weeks to race");
    weekSelect.value = weeksValue;
    weekSelect.disabled = true;
    $("pRaceDateHint").textContent = windowToRace.beyondPlanWindow
      ? "This race is more than 20 weeks away. The plan covers the final 20 weeks and starts " +
        planDateLabel(windowToRace.startMonday) + "."
      : "This " + windowToRace.weeks + "-week schedule ends on race day, " +
        planDateLabel(windowToRace.raceDate) + ".";
  }
  $("pRaceDate").min = planDateValue(new Date());
  $("pRaceDate").addEventListener("change", function () {
    syncRaceDatePlanLength();
    recommend();
  });
  function recommend() {
    var sel = $("pGoal").value, km = sel === "custom" ? parseFloat($("pCustom").value) : parseFloat(sel);
    var w = $("pWeeks"), hint = $("pRec");
    Array.prototype.forEach.call(w.options, function (o) { o.textContent = o.value + " weeks"; });
    if (!(km > 0)) { hint.textContent = ""; return; }
    if (km > 42) { hint.textContent = "Training plans support goal distances up to 42 km."; return; }
    var r = recWeeks(km);
    Array.prototype.forEach.call(w.options, function (o) { if (+o.value === r) o.textContent = o.value + " weeks (recommended)"; });
    if (!userSelectedWeeks && !$("pRaceDate").value) {
      w.value = String(r);
      manualWeeks = w.value;
    }
    hint.textContent = "Recommended: " + r + " weeks for " + (+km.toFixed(2)) +
      " km, enough to build fitness and taper before race day." +
      ($("pRaceDate").value ? " The race date determines the schedule length." : " You can choose a different length.");
  }

  function guide(km) { return km <= 3 ? [4, 1] : km <= 5 ? [6, 1] : km <= 10 ? [8, 1] : km <= 21 ? [12, 2] : [16, 2]; }
  function zp(name) {
    var z = ZONES.filter(function (x) { return x[0] === name; })[0];
    var a = secPerKm(cur.vd, z[1]), b = secPerKm(cur.vd, z[2]);
    return a && b ? mmss(a) + "\u2013" + mmss(b) + " /km" : "your " + name.toLowerCase() + " pace";
  }
  function prog(w, T, km) {
    var tp = guide(km)[1], build = Math.max(0, T - tp);
    if (w > build) { var n = w - build; return { p: Math.max(0, 1 - n / (tp + 1)), taper: true, n: n, tp: tp, rec: false }; }
    var p = build > 1 ? (w - 1) / (build - 1) : 1, rec = w % 4 === 0 && w < build;
    if (rec) p = Math.max(0, p - 0.18);
    return { p: p, taper: false, n: 0, tp: tp, rec: rec };
  }
  function rm(x) { return Math.max(15, Math.round(x / 5) * 5); }
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function fmt(km) { return +km.toFixed(2) + " km"; }

  function zmid(name, f) {
    var z = ZONES.filter(function (x) { return x[0] === name; })[0];
    var a = secPerKm(cur.vd, z[1]), b = secPerKm(cur.vd, z[2]);
    return a && b ? (a + b) / 2 : (cur.total / cur.km) * f;
  }
  function r1(x) { return Math.round(x * 10) / 10; }
  function kmTxt(x) { return x.toFixed(1) + " km"; }
  function wrapPlanText(text, width, indent) {
    var lines = [], prefix = indent || "", current = prefix;
    text.split(/\s+/).forEach(function (word) {
      var candidate = current.length > prefix.length ? current + " " + word : prefix + word;
      if (current.length > prefix.length && candidate.length > width) {
        lines.push(current);
        current = prefix + word;
      } else current = candidate;
    });
    if (current.length > prefix.length) lines.push(current);
    return lines;
  }
  function formatPlanText(out) {
    var title = out.querySelector("h2").textContent, lines = [title, new Array(title.length + 1).join("="), "", "PLAN OVERVIEW"];
    Array.prototype.forEach.call(out.querySelectorAll(".sumgrid .cell"), function (cell) {
      lines.push(cell.querySelector("h3").textContent + ": " + cell.querySelector("p").textContent);
    });
    var days = Array.prototype.map.call(out.querySelectorAll(".chips2 span"), function (day) { return day.textContent; });
    lines.push("Running days: " + days.join(", "));
    Array.prototype.forEach.call(out.children, function (child) {
      if (child.classList.contains("note") && child !== out.lastElementChild) {
        lines.push("", "PLAN NOTE");
        lines.push.apply(lines, wrapPlanText(child.textContent, 88, ""));
      }
    });
    var prediction = out.querySelector(".pred");
    if (prediction) {
      lines.push("", "RACE TIME ESTIMATE");
      Array.prototype.forEach.call(prediction.querySelectorAll(".pcol"), function (column) {
        lines.push(column.querySelector(".label").textContent + ": " + column.querySelector(".big").textContent);
      });
      var estimateNote = prediction.querySelector(".note");
      if (estimateNote) lines.push.apply(lines, wrapPlanText(estimateNote.textContent, 88, ""));
    }
    lines.push("", "WEEK-BY-WEEK PLAN");
    Array.prototype.forEach.call(out.querySelectorAll(".wk"), function (week) {
      var heading = week.querySelector(".wk-h h3").textContent;
      var dateRange = week.querySelector(".wk-date-range");
      var status = week.querySelector(".wk-r span").textContent;
      var total = week.querySelector(".tot").textContent;
      lines.push("", heading + (dateRange ? " (" + dateRange.textContent + ")" : "") +
        " - " + status + " - Total " + total);
      Array.prototype.forEach.call(week.querySelectorAll(".row"), function (row) {
        var day = row.querySelector(".dy").childNodes[0].textContent.trim();
        var date = row.querySelector(".planned-workout-date");
        var distance = row.querySelector(".rk").textContent;
        lines.push("  " + day + (date ? " · " + date.textContent : "") +
          " - " + row.querySelector(".nm").textContent + " (" + distance + ")");
        lines.push.apply(lines, wrapPlanText(row.querySelector(".ds").textContent, 88, "    "));
        lines.push("");
      });
    });
    if (out.lastElementChild && out.lastElementChild.classList.contains("note")) {
      lines.push("", "TRAINING NOTES");
      lines.push.apply(lines, wrapPlanText(out.lastElementChild.textContent, 88, ""));
    }
    return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
  }

  function sessions(km, w, T) {
    var q = prog(w, T, km), only = T <= q.tp;
    var vf = q.taper ? (q.n >= q.tp ? 0.65 : 0.8) : 1;
    var E = zp("Easy"), R = zp("Recovery"), I = zp("Interval"), M = zp("Marathon"), Rp = zp("Repetition");
    var pE = zmid("Easy", 1.25) / 60, pR = zmid("Recovery", 1.4) / 60, pI = zmid("Interval", 0.95) / 60; /* minutes per km */
    /* easy run: time based, converted to distance with your Easy pace */
    var easyMin = rm((25 + Math.min(km, 42) / 42 * 15 + q.p * 15) * vf);
    var easyKm = r1(easyMin / pE);
    /* long run: distance based, grows toward a goal-specific peak (capped at 3 hours) */
    var peak = Math.min(km <= 3 ? 6 : km <= 5 ? 8 : km <= 10 ? 14 : km <= 21 ? 20 : 32, 180 / pE);
    var start = Math.max(3, peak * 0.55);
    var longKm = only ? easyKm : r1(Math.max(3, (start + (peak - start) * q.p) * vf));
    var longMin = Math.max(15, Math.round(longKm * pE / 5) * 5);
    /* interval session: warm-up + reps + jog recoveries + cool-down */
    var wm = only ? 1 : q.taper ? 2 : km >= 21 ? 5 : km >= 10 ? 4 : 3;
    var reps = only ? 2 : q.taper ? (q.n >= q.tp ? 2 : 3) : q.rec ? 3 : Math.min(6, 4 + Math.floor(q.p * 3));
    var rec = only ? 1 : 2, wu = 10, cd = 10;
    var intKm = r1((wu + cd) / pE + (reps * wm) / pI + ((reps - 1) * rec) / pR);
    /* recovery run */
    var recMin = Math.max(15, rm((20 + q.p * 10) * (q.taper ? 0.85 : 1)));
    var recKm = r1(recMin / pR);
    var longTxt = only
      ? "A short easy run: about " + kmTxt(longKm) + " (around " + longMin + " minutes) at Easy pace (" + E + "). No long run is needed this close to race day."
      : "About " + kmTxt(longKm) + " (around " + longMin + " minutes) at Easy pace (" + E + "). Slow down or take a short walk break if you need one.";
    if (km >= 21 && w % 3 === 0 && !q.rec && !q.taper) longTxt += " If you feel comfortable, finish with 10 minutes around Marathon pace (" + M + ").";
    var intTxt = (q.taper || only ? "Warm" : "Warm") + " up for " + wu + " minutes at Easy pace (" + E + "). Run " + reps + " \u00d7 " + wm + " minute" + (wm > 1 ? "s" : "") + " at Interval pace (" + I + "), with " + rec + " minute" + (rec > 1 ? "s" : "") + " of very easy Recovery pace (" + R + ") between efforts. Cool down for " + cd + " minutes at Easy pace. Total about " + kmTxt(intKm) + "." + (q.taper || only ? " Keep it light and skip the faster running if you feel tired." : "");
    return {
      status: q.taper ? "Taper week " + q.n + " of " + q.tp : q.rec ? "Lighter week" : "Build steadily",
      interval: { n: only || q.taper ? "Light interval tune-up" : "Interval session", d: intTxt, km: intKm },
      long: { n: only ? "Short easy run" : "Long easy run", d: longTxt, km: longKm },
      recovery: { n: "Recovery run", d: recMin + " gentle minutes (about " + kmTxt(recKm) + ") at Recovery pace (" + R + "). You should be able to talk easily; skip this run if you feel tired.", km: recKm },
      easy: { n: "Easy run", d: "About " + kmTxt(easyKm) + " (around " + easyMin + " minutes) at Easy pace (" + E + "). Keep the effort relaxed and conversational." + (w % 2 === 0 ? " Finish with 4 relaxed 20-second strides near Repetition pace (" + Rp + "), with easy walking or jogging between." : ""), km: easyKm }
    };
  }

  function prediction(km, T) {
    var g = guide(km), est = cur.total * Math.pow(km / cur.km, 1.06);
    var tp = Math.min(Math.max(0, T - g[1]) / Math.max(1, g[0] - g[1]), 1.5);
    var box = el("div", "pred"), cols = el("div", "pcols");
    var c1 = el("div", "pcol"), c2 = el("div", "pcol");
    c1.appendChild(el("p", "label", (cur.km === km ? "Current " : "Estimated current ") + fmt(km) + " time"));
    c1.appendChild(el("p", "big", hms(est)));
    c2.appendChild(el("p", "label", "Possible after " + T + " weeks"));
    cols.appendChild(c1); cols.appendChild(c2); box.appendChild(cols);
    if (tp === 0) {
      c2.appendChild(el("p", "big", "Not enough time"));
      box.appendChild(el("p", "note", "This plan has no build weeks before the race. It can help you stay prepared, but there is too little time to estimate a faster finish."));
      return box;
    }
    var lo = 0.02 * tp, hi = Math.min(0.09, 0.06 * tp);
    c2.appendChild(el("p", "big", hms(est * (1 - hi)) + "\u2013" + hms(est * (1 - lo))));
    box.appendChild(el("p", "note", "Simple estimate: roughly " + Math.round(lo * 100) + "\u2013" + Math.round(hi * 100) + "% faster if you complete the plan and recover well." + (cur.km === km ? "" : " The starting time is estimated from your " + fmt(cur.km) + " result.") + " This is not a personalized prediction or a promise; training history, consistency, health, course, and weather all affect your result."));
    return box;
  }
  function raceDayWorkout(km, date, day) {
    return {
      day: day || planDateLabel(date, { weekday: "long" }),
      date: date,
      name: "Race day",
      description: "Run your " + fmt(km) + " goal race. Follow your pacing plan and adjust to how you feel.",
      km: km,
      race: true
    };
  }

  $("planForm").addEventListener("submit", function (e) {
    e.preventDefault();
    if (hasUnsavedPlan()) {
      var planForm = e.currentTarget;
      runWithPlanNavigation(function () { planForm.requestSubmit(); });
      return;
    }
    var err = function (m) {
      $("pErr").textContent = m; show("pErr", true); show("planOut", false); hidePlanDownloads();
    };
    show("pErr", false);
    var base = null;
    if ($("pBase").value === "calc" && last) base = last;
    else {
      var bsel = $("pbDist").value, bkm = bsel === "custom" ? parseFloat($("pbCustom").value) : parseFloat(bsel);
      var bh = Number($("pbH").value || 0), bm = Number($("pbM").value || 0), bs = Number($("pbS").value || 0);
      if (!Number.isFinite(bkm) || bkm <= 0 || bkm > 200) return err("Enter a race distance between 0.01 and 200 km.");
      if (![bh, bm, bs].every(Number.isInteger) || bh < 0 || bm < 0 || bs < 0 || bm > 59 || bs > 59) return err("Enter whole hours, minutes, and seconds; minutes and seconds must be between 0 and 59.");
      var bt = bh * 3600 + bm * 60 + bs;
      if (bt <= 0) return err("Enter a finish time greater than zero.");
      var bvd = vdot(bkm, bt);
      if (!bvd) return err("That time could not be used. Check the distance and time.");
      base = { km: bkm, total: bt, vd: bvd };
    }
    cur = base;
    var sel = $("pGoal").value;
    var km = sel === "custom" ? parseFloat($("pCustom").value) : parseFloat(sel);
    if (!sel) return err("Choose a goal race distance.");
    if (!Number.isFinite(km) || km <= 0 || km > 42) return err("Training plans support goal distances from 0.01 to 42 km.");
    var picked = Array.prototype.slice.call($("pDays").querySelectorAll("input:checked")).map(function (i) { return i.value; });
    if (picked.length < 3 || picked.length > 6) return err("Choose 3 to 6 days to run.");
    var raceDateValue = $("pRaceDate").value;
    var planWindow = raceDateValue ? getRacePlanWindow(raceDateValue) : null;
    if (raceDateValue && !planWindow) return err("Choose a valid race date of today or later.");
    $("pRaceDate").min = planDateValue(new Date());
    var T = planWindow ? planWindow.weeks : parseInt($("pWeeks").value, 10), g = guide(km);
    var days = DAYS.filter(function (d) { return picked.indexOf(d[0]) > -1; });
    var out = $("planOut"); out.innerHTML = "";
    out.appendChild(el("h2", "", T + "-week plan for " + fmt(km)));
    var wkS = [], wkT = [], weekSchedules = [];
    var raceDayNumber = planWindow ? planDayNumber(planWindow.raceDate) : null;
    for (var q0 = 1; q0 <= T; q0++) {
      var s0 = sessions(km, q0, T); wkS.push(s0);
      var scheduled = [];
      if (!planWindow) {
        days.forEach(function (day, index) {
          var type = ORDER[days.length][index], workout = s0[type];
          scheduled.push({ day: day[1], type: type, name: workout.n, description: workout.d, km: workout.km });
        });
      } else {
        var weekStartDate = new Date(planWindow.startMonday.getTime());
        weekStartDate.setDate(weekStartDate.getDate() + (q0 - 1) * 7);
        var weekStartNumber = planDayNumber(weekStartDate), raceAdded = false;
        days.forEach(function (day, index) {
          var workoutDate = new Date(weekStartDate.getTime());
          workoutDate.setDate(workoutDate.getDate() + DAYS.indexOf(day));
          var workoutDayNumber = planDayNumber(workoutDate);
          if (workoutDayNumber < planWindow.todayDay || workoutDayNumber > raceDayNumber) return;
          if (workoutDayNumber === raceDayNumber) {
            scheduled.push(raceDayWorkout(km, workoutDate, day[1]));
            raceAdded = true;
            return;
          }
          var type = ORDER[days.length][index], workout = s0[type];
          scheduled.push({
            day: day[1],
            date: workoutDate,
            type: type,
            name: workout.n,
            description: workout.d,
            km: workout.km
          });
        });
        if (!raceAdded && raceDayNumber >= weekStartNumber && raceDayNumber <= weekStartNumber + 6) {
          scheduled.push(raceDayWorkout(km, planWindow.raceDate));
        }
        scheduled.sort(function (a, b) { return planDayNumber(a.date) - planDayNumber(b.date); });
      }
      weekSchedules.push(scheduled);
      wkT.push(r1(scheduled.reduce(function (total, workout) { return total + workout.km; }, 0)));
    }
    var totKm = r1(wkT.reduce(function (a, b) { return a + b; }, 0)), peakKm = Math.max.apply(null, wkT);
    var sg = el("div", "sumgrid");
    var overviewItems = [
      ["Goal", fmt(km)], ["Plan length", T + " weeks"], ["Runs per week", String(days.length)],
      ["Total distance", kmTxt(totKm)], ["Peak week", kmTxt(peakKm)],
      ["Based on", fmt(cur.km) + " in " + hms(cur.total)]
    ];
    if (planWindow) {
      var actualStart = new Date(planWindow.startMonday.getTime()), today = new Date();
      today.setHours(0, 0, 0, 0);
      if (planDayNumber(actualStart) < planWindow.todayDay) actualStart = today;
      overviewItems.push(["Race day", planDateLabel(planWindow.raceDate)]);
      overviewItems.push(["Plan starts", planDateLabel(actualStart)]);
    }
    overviewItems.forEach(function (x) {
      var c = el("div", "cell"); c.appendChild(el("h3", "", x[0])); c.appendChild(el("p", "", x[1])); sg.appendChild(c);
    });
    out.appendChild(sg);
    var ch = el("div", "chips2");
    days.forEach(function (d) { ch.appendChild(el("span", "", d[1].slice(0, 3))); });
    out.appendChild(ch);
    if (T < g[0]) out.appendChild(el("p", "note", "For " + fmt(km) + ", about " + g[0] + " weeks is a more typical build. A shorter plan works best if you already run regularly."));
    out.appendChild(prediction(km, T));
    var lg = el("div", "legend");
    var legendItems = [["l-easy", "Easy run"], ["l-interval", "Intervals"], ["l-long", "Long run"], ["l-recovery", "Recovery"]];
    if (planWindow) legendItems.push(["l-race", "Race day"]);
    legendItems.forEach(function (x) {
      var sp = el("span"); sp.appendChild(el("i", x[0])); sp.appendChild(document.createTextNode(x[1])); lg.appendChild(sp);
    });
    out.appendChild(lg);
    var progressWeeks = [];
    for (var w = 1; w <= T; w++) {
      var s = wkS[w - 1], wk = el("article", "wk"), hd = el("div", "wk-h"), rt = el("div", "wk-r");
      var progressWeek = { number: w, status: s.status, totalKm: wkT[w - 1], workouts: [] };
      var displayWeekStart = null, displayWeekEnd = null;
      if (planWindow) {
        displayWeekStart = new Date(planWindow.startMonday.getTime());
        displayWeekStart.setDate(displayWeekStart.getDate() + (w - 1) * 7);
        displayWeekEnd = new Date(displayWeekStart.getTime());
        displayWeekEnd.setDate(displayWeekEnd.getDate() + 6);
        if (planDayNumber(displayWeekEnd) > raceDayNumber) displayWeekEnd = new Date(planWindow.raceDate.getTime());
        progressWeek.startDate = planDateValue(displayWeekStart);
        progressWeek.endDate = planDateValue(displayWeekEnd);
      }
      hd.appendChild(el("h3", "", "Week " + w));
      if (planWindow) {
        hd.appendChild(el("small", "wk-date-range",
          planDateLabel(displayWeekStart, { month: "short", day: "numeric" }) + " - " +
          planDateLabel(displayWeekEnd, { month: "short", day: "numeric", year: "numeric" })));
      }
      rt.appendChild(el("span", "", s.status)); rt.appendChild(el("span", "tot", "\u2248 " + kmTxt(wkT[w - 1])));
      hd.appendChild(rt); wk.appendChild(hd);
      weekSchedules[w - 1].forEach(function (scheduledWorkout) {
        var type = scheduledWorkout.race ? "race" : scheduledWorkout.type;
        var r = el("div", "row t-" + type), b = el("div"), dy = el("div", "dy");
        progressWeek.workouts.push({
          day: scheduledWorkout.day,
          name: scheduledWorkout.name,
          distanceKm: scheduledWorkout.km,
          date: scheduledWorkout.date ? planDateValue(scheduledWorkout.date) : null,
          raceDay: !!scheduledWorkout.race,
          done: false,
          completedAt: null
        });
        dy.appendChild(document.createTextNode(scheduledWorkout.day));
        if (scheduledWorkout.date) {
          var workoutDate = el("time", "planned-workout-date",
            planDateLabel(scheduledWorkout.date, { month: "short", day: "numeric" }));
          workoutDate.dateTime = planDateValue(scheduledWorkout.date);
          dy.appendChild(workoutDate);
        }
        dy.appendChild(el("span", "rk", kmTxt(scheduledWorkout.km)));
        r.appendChild(dy);
        b.appendChild(el("p", "nm", scheduledWorkout.name));
        b.appendChild(el("p", "ds", scheduledWorkout.description));
        r.appendChild(b); wk.appendChild(r);
      });
      progressWeeks.push(progressWeek);
      out.appendChild(wk);
    }
    out.appendChild(el("p", "note", "Distances are estimates worked out from your training paces and rounded to 0.1 km; effort matters more than the exact number. Adjust sessions for hills, heat, fatigue, and how you feel. If anything hurts, rest and see a professional."));
    show("planOut", true);
    hidePlanDownloads();
    var text = formatPlanText(out);
    var stem = T + "-week-training-plan-" + parseFloat(km.toFixed(2)).toString().replace(".", "-") + "-km";
    var title = out.querySelector("h2").textContent;
    currentPlan = {
      title: title,
      goalDistance: fmt(km),
      baseRace: fmt(cur.km) + " in " + hms(cur.total),
      raceDate: raceDateValue || null,
      planStartDate: planWindow ? planDateValue(actualStart) : null,
      createdAt: Date.now(),
      weeks: progressWeeks
    };
    updateSaveButton();
    addDownload("downloadPlan", new Blob([text], { type: "text/plain;charset=utf-8" }), stem + ".txt");
    addDownload("downloadWord", new Blob([wordDocument(title, text)], { type: "application/rtf;charset=utf-8" }), stem + ".rtf");
    $("downloadImage").download = stem + ".png";
    $("downloadOptions").hidden = false;
    $("saveProgress").hidden = !memberSaveEnabled;
    planImage(text, title, function (blob) {
      if (!blob) {
        $("downloadImage").textContent = "Image unavailable";
        $("downloadErr").textContent = "Could not create the PNG image. Try the text, Word, or PDF option instead.";
        show("downloadErr", true);
        return;
      }
      addDownload("downloadImage", blob, stem + ".png");
      $("downloadImage").textContent = "Image (.png)";
      $("downloadImage").removeAttribute("aria-disabled");
    });
    out.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  ready();
})();

(function () {
  var $ = function (i) { return document.getElementById(i); };
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  var SUPABASE_URL = "https://jydspnzgrdefnmokreeq.supabase.co";
  var SUPABASE_PUBLISHABLE_KEY = "sb_publishable_Ouz1Xl5xCtuOFDoAjJUBtA_xeY-XzRy";
  var supabaseClient = window.supabase && typeof window.supabase.createClient === "function"
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
    : null;
  var activeSession = null, cloudReady = false, cloudHydrating = false;
  var cloudSyncQueue = Promise.resolve(), authLoadId = 0, cloudSyncVersion = 0;
  function installPasswordToggles() {
    var eyeIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
    var eyeOffIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 3l18 18"></path><path d="M10.6 5.2A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a15.7 15.7 0 0 1-3.1 3.9M6.2 6.2C3.5 8 2 12 2 12s3.6 7 10 7a10.5 10.5 0 0 0 3-.4"></path><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"></path></svg>';
    Array.prototype.forEach.call(document.querySelectorAll('input[type="password"]'), function (input) {
      var label = input.labels && input.labels.length ? input.labels[0].textContent.trim() : input.getAttribute("aria-label") || "password";
      var wrapper = el("div", "password-wrap"), button = el("button", "password-toggle");
      input.parentNode.insertBefore(wrapper, input);
      wrapper.appendChild(input);
      button.type = "button";
      button.setAttribute("aria-label", "Show " + label);
      button.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-controls", input.id);
      button.innerHTML = eyeIcon;
      button.addEventListener("click", function () {
        var showing = input.type === "password";
        input.type = showing ? "text" : "password";
        button.setAttribute("aria-label", (showing ? "Hide " : "Show ") + label);
        button.setAttribute("aria-pressed", String(showing));
        button.innerHTML = showing ? eyeOffIcon : eyeIcon;
      });
      wrapper.appendChild(button);
    });
  }
  installPasswordToggles();
  function capitalizeFirstLetter(input) {
    var value = input.value;
    if (!value) return;
    var capitalized = value.charAt(0).toUpperCase() + value.slice(1);
    if (capitalized === value) return;
    var start = input.selectionStart, end = input.selectionEnd;
    input.value = capitalized;
    if (start !== null && end !== null) input.setSelectionRange(start, end);
  }
  Array.prototype.forEach.call(document.querySelectorAll('input[autocomplete="username"], input[autocomplete="given-name"], input[autocomplete="family-name"]'), function (input) {
    input.addEventListener("input", function () { capitalizeFirstLetter(input); });
  });
  function load(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function writeCache(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function save(k, v) {
    var previous = load(k, null);
    if (!writeCache(k, v)) return false;
    if (cloudReady && !cloudHydrating &&
        ["cr_members", "cr_progress", "cr_events", "cr_coach_notes", "cr_admin_audit",
          "cr_singlet_titles", "cr_singlet_meta", "cr_singlet_designs", "cr_users"].indexOf(k) > -1) {
      queueCloudWrite(k, v, previous);
    }
    return true;
  }
  var users = [], members = load("cr_members", []), progressRecords = load("cr_progress", []), raceEvents = load("cr_events", []), adminAudit = load("cr_admin_audit", []), coachNotes = load("cr_coach_notes", {}), me = null, editId = null, photo = "", mode = "in", guestView = false;
  var presenceKey = "", presenceOwner = "";
  if (!Array.isArray(progressRecords)) progressRecords = [];
  if (!Array.isArray(raceEvents)) raceEvents = [];
  if (!Array.isArray(adminAudit)) adminAudit = [];
  if (!coachNotes || typeof coachNotes !== "object" || Array.isArray(coachNotes)) coachNotes = {};
  var enc = new TextEncoder();
  function b64(b) { return btoa(String.fromCharCode.apply(null, new Uint8Array(b))); }
  function salt() { var a = new Uint8Array(16); crypto.getRandomValues(a); return b64(a); }
  function hash(txt, s) {
    return crypto.subtle.importKey("raw", enc.encode(txt), "PBKDF2", false, ["deriveBits"]).then(function (k) {
      return crypto.subtle.deriveBits({ name: "PBKDF2", salt: enc.encode(s), iterations: 100000, hash: "SHA-256" }, k, 256);
    }).then(b64);
  }
  function who() { return users.filter(function (u) { return u.u === me; })[0] || null; }
  function isAdmin(u) { return !!u && u.role === "admin"; }
  function accountLabel(id) {
    var account = users.filter(function (item) { return item.u === id; })[0];
    return account ? account.display || account.username || account.u : id || "Administrator";
  }
  function cloudError(result, label) {
    if (result.error) throw new Error(label + ": " + result.error.message);
    return result.data || [];
  }
  function toMillis(value) {
    var time = value ? new Date(value).getTime() : 0;
    return Number.isFinite(time) ? time : 0;
  }
  function mapCloudProfile(profile) {
    return {
      u: profile.id,
      id: profile.id,
      username: profile.username,
      display: profile.display_name || profile.username,
      role: profile.role,
      separateAdmin: profile.role === "admin",
      requestedRole: profile.requested_role,
      approvalStatus: profile.approval_status,
      disabled: profile.disabled,
      createdAt: toMillis(profile.created_at)
    };
  }
  function publicImageUrl(bucket, path) {
    if (!path) return "";
    if (/^https?:\/\//i.test(path)) return path;
    return supabaseClient.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  }
  function setCloudSyncStatus(message, isError) {
    var status = $("cloudSyncStatus");
    if (!status) return;
    status.textContent = message || "";
    status.hidden = !message;
    status.classList.toggle("error", !!isError);
  }
  function cacheCloudState() {
    var pending = readPendingCloudWrites();
    var keepSingletCache = Object.keys(pending).some(function (owner) {
      var entries = pending[owner] || {};
      return entries.cr_singlet_designs || entries.cr_singlet_titles || entries.cr_singlet_meta;
    });
    [
      ["cr_members", members], ["cr_progress", progressRecords], ["cr_events", raceEvents],
      ["cr_coach_notes", coachNotes], ["cr_admin_audit", adminAudit],
      ["cr_singlet_designs", singletDesigns], ["cr_singlet_titles", singletNameOverrides],
      ["cr_singlet_meta", singletMetadata]
    ].forEach(function (item) {
      if (keepSingletCache && item[0].indexOf("cr_singlet_") === 0) return;
      writeCache(item[0], item[1]);
    });
  }
  function loadPublicSingletData() {
    if (!supabaseClient) return Promise.resolve();
    var requestId = authLoadId;
    return Promise.all([
      supabaseClient.from("singlet_designs").select("*").order("created_at", { ascending: false }),
      supabaseClient.from("singlet_names").select("*"),
      supabaseClient.from("singlet_metadata").select("*"),
      supabaseClient.from("member_profiles").select("*").order("created_at", { ascending: true })
    ]).then(function (results) {
      if (requestId !== authLoadId || activeSession) return;
      var designs = cloudError(results[0], "Could not load singlet designs");
      var names = cloudError(results[1], "Could not load singlet names");
      var metadata = cloudError(results[2], "Could not load singlet settings");
      var publicMembers = cloudError(results[3], "Could not load team profiles");
      members = publicMembers.map(function (row) {
        return {
          id: row.owner, owner: row.owner, name: row.name, role: row.role_title,
          location: row.location, goal: row.goal, bio: row.bio,
          photo: publicImageUrl("member-photos", row.photo_path),
          photoPath: row.photo_path,
          createdAt: toMillis(row.created_at)
        };
      });
      singletDesigns = designs.map(function (row) {
        return {
          id: row.id, title: row.title, objectPath: row.object_path,
          image: publicImageUrl("singlet-designs", row.object_path),
          createdAt: toMillis(row.created_at)
        };
      });
      singletNameOverrides = {};
      names.forEach(function (row) { singletNameOverrides[row.design_id] = row.title; });
      singletMetadata = {};
      metadata.forEach(function (row) {
        singletMetadata[row.design_id] = { category: row.category || undefined, featured: row.featured };
      });
      singletLoadError = "";
      singletTitleLoadError = "";
      singletMetadataLoadError = "";
      cacheCloudState();
      renderSingletGallery();
    }).catch(function (error) {
      if (requestId !== authLoadId || activeSession) return;
      setCloudSyncStatus("Could not load shared singlet designs from Supabase.", true);
      console.error("Supabase public singlet load failed:", error);
    });
  }
  function readPendingCloudWrites() {
    try {
      var value = localStorage.getItem("cr_pending_cloud_sync");
      var parsed = value ? JSON.parse(value) : {};
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
      console.error("Could not read pending Supabase changes:", error);
      return {};
    }
  }
  function writePendingCloudWrites(pending) {
    try {
      localStorage.setItem("cr_pending_cloud_sync", JSON.stringify(pending));
      return true;
    } catch (error) {
      console.error("Could not save pending Supabase changes:", error);
      return false;
    }
  }
  function pendingCloudValue(key, entry) {
    if (!entry || !entry.nextFromCache) return entry && entry.next;
    try {
      var value = localStorage.getItem(key);
      if (!value) throw new Error("Pending data is missing from browser storage.");
      return JSON.parse(value);
    } catch (error) {
      console.error("Could not restore pending data for " + key + ":", error);
      setCloudSyncStatus("A pending change could not be restored from this browser. Check its saved data before continuing.", true);
      return undefined;
    }
  }
  function applyPendingCloudChanges(pending) {
    Object.keys(pending).forEach(function (key) {
      var entry = pending[key];
      var value = pendingCloudValue(key, entry);
      if (value === undefined) return;
      if (key === "cr_members" && Array.isArray(value)) members = value;
      else if (key === "cr_progress" && Array.isArray(value)) progressRecords = value;
      else if (key === "cr_events" && Array.isArray(value)) raceEvents = value;
      else if (key === "cr_coach_notes" && value && typeof value === "object" && !Array.isArray(value)) coachNotes = value;
      else if (key === "cr_admin_audit" && Array.isArray(value) && isAdmin(who())) adminAudit = value;
      else if (key === "cr_singlet_designs" && Array.isArray(value) && isAdmin(who())) singletDesigns = value;
      else if (key === "cr_singlet_titles" && value && typeof value === "object" && isAdmin(who())) singletNameOverrides = value;
      else if (key === "cr_singlet_meta" && value && typeof value === "object" && isAdmin(who())) singletMetadata = value;
    });
  }
  function clearCloudState() {
    me = null;
    users = [];
    members = [];
    progressRecords = [];
    raceEvents = [];
    adminAudit = [];
    coachNotes = {};
    cloudReady = false;
    activeSession = null;
    cacheCloudState();
    render();
    loadPublicSingletData();
  }
  function loadCloudState(session) {
    var requestId = ++authLoadId;
    if (!session || !session.user) {
      clearCloudState();
      return Promise.resolve();
    }
    return supabaseClient.from("profiles").select("*").eq("id", session.user.id).maybeSingle()
      .then(function (profileResult) {
        if (profileResult.error) throw new Error("Could not load your account profile.");
        var profile = profileResult.data;
        if (!profile || profile.disabled) {
          return supabaseClient.auth.signOut().then(function () {
            clearCloudState();
            msg("aErr", profile && profile.disabled
              ? "This account is deactivated. Contact the administrator."
              : "Your account profile is missing. Contact the administrator.");
          });
        }
        var account = mapCloudProfile(profile);
        var profileQuery = supabaseClient.from("profiles").select("*").order("created_at", { ascending: false });
        if (!isAdmin(account)) profileQuery = profileQuery.eq("id", session.user.id);
        return Promise.all([
          profileQuery,
          supabaseClient.from("member_profiles").select("*"),
          supabaseClient.from("member_goals").select("*"),
          supabaseClient.from("training_plans").select("*"),
          supabaseClient.from("race_events").select("*"),
          supabaseClient.from("coach_notes").select("*"),
          isAdmin(account) ? supabaseClient.from("admin_audit").select("*").order("occurred_at", { ascending: false }).limit(100) : Promise.resolve({ data: [], error: null }),
          supabaseClient.from("singlet_designs").select("*").order("created_at", { ascending: false }),
          supabaseClient.from("singlet_names").select("*"),
          supabaseClient.from("singlet_metadata").select("*")
        ]).then(function (results) {
          if (requestId !== authLoadId) return;
          var cloudProfiles = cloudError(results[0], "Could not load accounts");
          var cloudMembers = cloudError(results[1], "Could not load team profiles");
          var cloudGoals = cloudError(results[2], "Could not load race goals");
          var cloudPlans = cloudError(results[3], "Could not load training plans");
          var cloudEvents = cloudError(results[4], "Could not load race events");
          var cloudNotes = cloudError(results[5], "Could not load coaching notes");
          var cloudAudit = cloudError(results[6], "Could not load admin activity");
          var cloudDesigns = cloudError(results[7], "Could not load singlet designs");
          var cloudNames = cloudError(results[8], "Could not load singlet names");
          var cloudMetadata = cloudError(results[9], "Could not load singlet settings");
          users = cloudProfiles.map(mapCloudProfile);
          members = cloudMembers.map(function (row) {
            var goal = cloudGoals.filter(function (item) { return item.owner === row.owner; })[0];
            return {
              id: row.owner, owner: row.owner, name: row.name, role: row.role_title,
              location: row.location, goal: row.goal, bio: row.bio,
              photo: publicImageUrl("member-photos", row.photo_path),
              photoPath: row.photo_path,
              createdAt: toMillis(row.created_at), goalRace: goal && goal.goal_race || undefined
            };
          });
          progressRecords = cloudPlans.map(function (row) {
            return { owner: row.owner, plan: row.plan, savedAt: toMillis(row.saved_at) };
          });
          raceEvents = cloudEvents.map(function (row) {
            return {
              id: row.id, owner: row.owner, name: row.name, eventDate: row.event_date,
              distanceKm: Number(row.distance_km), timeSeconds: Number(row.time_seconds),
              createdAt: toMillis(row.created_at)
            };
          });
          coachNotes = {};
          cloudNotes.forEach(function (row) {
            coachNotes[row.owner] = {
              text: row.note, updatedAt: toMillis(row.updated_at),
              actor: row.actor || "Administrator"
            };
          });
          adminAudit = cloudAudit.map(function (row) {
            return {
              id: row.id, at: toMillis(row.occurred_at), actor: row.actor || "Administrator",
              action: row.action, details: row.details
            };
          });
          singletDesigns = cloudDesigns.map(function (row) {
            return {
              id: row.id, title: row.title, objectPath: row.object_path,
              image: publicImageUrl("singlet-designs", row.object_path),
              createdAt: toMillis(row.created_at)
            };
          });
          singletNameOverrides = {};
          cloudNames.forEach(function (row) { singletNameOverrides[row.design_id] = row.title; });
          singletMetadata = {};
          cloudMetadata.forEach(function (row) {
            singletMetadata[row.design_id] = {
              category: row.category || undefined, featured: row.featured
            };
          });
          singletLoadError = "";
          singletTitleLoadError = "";
          singletMetadataLoadError = "";
          me = session.user.id;
          activeSession = session;
          cloudReady = true;
          cloudHydrating = true;
          var allPending = readPendingCloudWrites();
          var pendingForUser = allPending[me] && typeof allPending[me] === "object" ? allPending[me] : {};
          applyPendingCloudChanges(pendingForUser);
          cacheCloudState();
          cloudHydrating = false;
          ensureMemberProfile(who());
          if (Object.keys(pendingForUser).length) {
            Object.keys(pendingForUser).forEach(function (key) {
              var pendingWrite = pendingForUser[key];
              if (pendingWrite && (pendingWrite.nextFromCache || Object.prototype.hasOwnProperty.call(pendingWrite, "next"))) {
                var pendingValue = pendingCloudValue(key, pendingWrite);
                if (pendingValue !== undefined) queueCloudWrite(key, pendingValue, pendingWrite.previous);
              }
            });
          } else setCloudSyncStatus("");
          render();
        });
      })
      .catch(function (error) {
        if (requestId !== authLoadId) return;
        cloudReady = false;
        setCloudSyncStatus("Could not load your Supabase data. Check your connection and sign in again.", true);
        msg("aErr", "Could not load your account data. Please try again.");
        render();
        console.error("Supabase account load failed:", error);
      });
  }
  function isCloudId(value) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value || ""); }
  function newCloudId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    if (!window.crypto || typeof window.crypto.getRandomValues !== "function") return null;
    var bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    return Array.prototype.map.call(bytes, function (byte, index) {
      return (index === 4 || index === 6 || index === 8 || index === 10 ? "-" : "") +
        byte.toString(16).padStart(2, "0");
    }).join("");
  }
  function checkCloudWrite(result, label) {
    if (result.error) throw new Error(label + ": " + result.error.message);
    return result.data;
  }
  function memberPhotoPath(member) {
    if (!member.photo || member.photo.indexOf("data:image/") !== 0) {
      return Promise.resolve(member.photo ? member.photoPath || null : null);
    }
    if (!isCloudId(member.owner)) return Promise.reject(new Error("Member photo owner is not a Supabase user."));
    if (isAdmin(who()) && member.owner !== me && !member.photoPath) {
      return Promise.reject(new Error("An administrator cannot create a new member photo object; the member must upload their own photo first."));
    }
    var path = member.owner + "/profile.jpg";
    return fetch(member.photo).then(function (response) {
      if (!response.ok) throw new Error("Could not prepare member photo.");
      return response.blob();
    }).then(function (blob) {
      return supabaseClient.storage.from("member-photos").upload(path, blob, {
        contentType: blob.type || "image/jpeg",
        upsert: true
      });
    }).then(function (result) {
      checkCloudWrite(result, "Could not upload member photo");
      member.photoPath = path;
      member.photo = publicImageUrl("member-photos", path);
      return path;
    });
  }
  function syncMemberProfiles(next, previous) {
    var valid = next.filter(function (member) { return isCloudId(member.owner); });
    return Promise.all(valid.map(function (member) {
      return memberPhotoPath(member).then(function (photoPath) {
        var now = new Date().toISOString();
        return supabaseClient.from("member_profiles").upsert({
          owner: member.owner,
          name: member.name,
          role_title: member.role || "",
          location: member.location || "",
          goal: member.goal || "",
          bio: member.bio || "",
          photo_path: photoPath,
          updated_at: now
        }, { onConflict: "owner" });
      }).then(function (result) { checkCloudWrite(result, "Could not save member profile"); });
    })).then(function () {
      return Promise.all(valid.map(function (member) {
        if (member.goalRace) {
          return supabaseClient.from("member_goals").upsert({
            owner: member.owner, goal_race: member.goalRace, updated_at: new Date().toISOString()
          }, { onConflict: "owner" }).then(function (result) { checkCloudWrite(result, "Could not save race goal"); });
        }
        return supabaseClient.from("member_goals").delete().eq("owner", member.owner)
          .then(function (result) { checkCloudWrite(result, "Could not remove race goal"); });
      }));
    }).then(function () {
      var removed = (previous || []).filter(function (member) {
        return isCloudId(member.owner) && !next.some(function (item) { return item.owner === member.owner; });
      });
      return Promise.all(removed.map(function (member) {
        return supabaseClient.from("member_profiles").delete().eq("owner", member.owner)
          .then(function (result) {
            checkCloudWrite(result, "Could not remove member profile");
            if (!member.photoPath) return;
            return supabaseClient.storage.from("member-photos").remove([member.photoPath])
              .then(function (photoResult) { checkCloudWrite(photoResult, "Could not remove member photo"); });
          });
      }));
    }).then(function () { writeCache("cr_members", next); });
  }
  function syncTrainingPlans(next, previous) {
    var valid = next.filter(function (record) { return isCloudId(record.owner) && record.plan; });
    var upsert = valid.length
      ? supabaseClient.from("training_plans").upsert(valid.map(function (record) {
        return { owner: record.owner, plan: record.plan, saved_at: new Date(record.savedAt || Date.now()).toISOString() };
      }), { onConflict: "owner" }).then(function (result) { checkCloudWrite(result, "Could not save training plan"); })
      : Promise.resolve();
    return upsert.then(function () {
      var removed = (previous || []).filter(function (record) {
        return isCloudId(record.owner) && !valid.some(function (item) { return item.owner === record.owner; });
      });
      return Promise.all(removed.map(function (record) {
        return supabaseClient.from("training_plans").delete().eq("owner", record.owner)
          .then(function (result) { checkCloudWrite(result, "Could not remove training plan"); });
      }));
    });
  }
  function syncRaceEvents(next, previous) {
    var valid = next.filter(function (record) { return isCloudId(record.owner); });
    var upsert = valid.length
      ? supabaseClient.from("race_events").upsert(valid.map(function (record) {
        return {
          id: record.id, owner: record.owner, name: record.name, event_date: record.eventDate,
          distance_km: record.distanceKm, time_seconds: record.timeSeconds,
          created_at: new Date(record.createdAt || Date.now()).toISOString()
        };
      }), { onConflict: "id" }).then(function (result) { checkCloudWrite(result, "Could not save race results"); })
      : Promise.resolve();
    return upsert.then(function () {
      var removed = (previous || []).filter(function (record) {
        return isCloudId(record.owner) && !next.some(function (item) { return item.id === record.id; });
      });
      return Promise.all(removed.map(function (record) {
        return supabaseClient.from("race_events").delete().eq("id", record.id)
          .then(function (result) { checkCloudWrite(result, "Could not remove race result"); });
      }));
    });
  }
  function syncCoachNotes(next) {
    var rows = Object.keys(next).filter(isCloudId).map(function (owner) {
      return {
        owner: owner, actor: isCloudId(next[owner].actor) ? next[owner].actor : me,
        note: next[owner].text, updated_at: new Date(next[owner].updatedAt || Date.now()).toISOString()
      };
    });
    var upsert = rows.length
      ? supabaseClient.from("coach_notes").upsert(rows, { onConflict: "owner" })
        .then(function (result) { checkCloudWrite(result, "Could not save coaching notes"); })
      : Promise.resolve();
    return upsert.then(function () {
      return supabaseClient.from("coach_notes").select("owner").then(function (result) {
        var existing = checkCloudWrite(result, "Could not list coaching notes");
        var removed = existing.filter(function (row) { return !Object.prototype.hasOwnProperty.call(next, row.owner); });
        return Promise.all(removed.map(function (row) {
          return supabaseClient.from("coach_notes").delete().eq("owner", row.owner)
            .then(function (deleteResult) { checkCloudWrite(deleteResult, "Could not clear coaching note"); });
        }));
      });
    });
  }
  function syncAdminAudit(next, previous) {
    var previousIds = (previous || []).map(function (entry) { return entry.id; });
    var rows = next.filter(function (entry) {
      return isCloudId(entry.id) && previousIds.indexOf(entry.id) < 0;
    }).map(function (entry) {
      return {
        id: entry.id, actor: isCloudId(entry.actor) ? entry.actor : me,
        action: entry.action, details: entry.details || "",
        occurred_at: new Date(entry.at || Date.now()).toISOString()
      };
    });
    if (!rows.length) return Promise.resolve();
    return supabaseClient.from("admin_audit").insert(rows)
      .then(function (result) { checkCloudWrite(result, "Could not save admin activity"); });
  }
  function syncSingletNames(next, previous) {
    var rows = Object.keys(next).map(function (id) { return { design_id: id, title: next[id] }; });
    var upsert = rows.length
      ? supabaseClient.from("singlet_names").upsert(rows, { onConflict: "design_id" })
        .then(function (result) { checkCloudWrite(result, "Could not save singlet names"); })
      : Promise.resolve();
    return upsert.then(function () {
      var removed = Object.keys(previous || {}).filter(function (id) {
        return !Object.prototype.hasOwnProperty.call(next, id);
      });
      return Promise.all(removed.map(function (id) {
        return supabaseClient.from("singlet_names").delete().eq("design_id", id)
          .then(function (result) { checkCloudWrite(result, "Could not remove singlet name"); });
      }));
    });
  }
  function syncSingletMetadata(next, previous) {
    var rows = Object.keys(next).map(function (id) {
      return { design_id: id, category: next[id].category || null, featured: next[id].featured === true };
    });
    var upsert = rows.length
      ? supabaseClient.from("singlet_metadata").upsert(rows, { onConflict: "design_id" })
        .then(function (result) { checkCloudWrite(result, "Could not save singlet settings"); })
      : Promise.resolve();
    return upsert.then(function () {
      var removed = Object.keys(previous || {}).filter(function (id) {
        return !Object.prototype.hasOwnProperty.call(next, id);
      });
      return Promise.all(removed.map(function (id) {
        return supabaseClient.from("singlet_metadata").delete().eq("design_id", id)
          .then(function (result) { checkCloudWrite(result, "Could not remove singlet settings"); });
      }));
    });
  }
  function dataUrlBlob(value) {
    return fetch(value).then(function (response) {
      if (!response.ok) throw new Error("Could not prepare the image.");
      return response.blob();
    });
  }
  function syncSingletDesigns(next, previous) {
    if (!isAdmin(who())) return Promise.reject(new Error("Administrator access is required to sync singlet designs."));
    if (!Array.isArray(next) || !next.every(isValidSingletDesign)) {
      return Promise.reject(new Error("Singlet design data is invalid."));
    }
    var uploads = next.map(function (design) {
      var path = design.id + ".jpg";
      var upload = design.image && design.image.indexOf("data:image/") === 0
        ? dataUrlBlob(design.image).then(function (blob) {
          return supabaseClient.storage.from("singlet-designs").upload(path, blob, {
            contentType: blob.type || "image/jpeg", upsert: true
          });
        }).then(function (result) { checkCloudWrite(result, "Could not upload singlet design"); })
        : Promise.resolve();
      return upload.then(function () {
        design.objectPath = path;
        design.image = publicImageUrl("singlet-designs", path);
        return supabaseClient.from("singlet_designs").upsert({
          id: design.id, title: design.title, object_path: path, created_by: me
        }, { onConflict: "id" });
      }).then(function (result) { checkCloudWrite(result, "Could not publish singlet design"); });
    });
    return Promise.all(uploads).then(function () {
      writeCache("cr_singlet_designs", next);
      var removed = (previous || []).filter(function (design) {
        return !next.some(function (item) { return item.id === design.id; });
      });
      return Promise.all(removed.map(function (design) {
        var removeImage = design.objectPath
          ? supabaseClient.storage.from("singlet-designs").remove([design.objectPath])
          : Promise.resolve({ data: [], error: null });
        return removeImage.then(function (imageResult) {
          checkCloudWrite(imageResult, "Could not delete singlet image");
          return supabaseClient.from("singlet_designs").delete().eq("id", design.id);
        }).then(function (result) { checkCloudWrite(result, "Could not remove singlet design"); });
      }));
    });
  }
  function syncProfileAccess(next, previous) {
    if (!isAdmin(who())) return Promise.reject(new Error("Administrator access is required to update account access."));
    var changes = next.filter(function (account) {
      var old = (previous || []).filter(function (item) { return item.u === account.u; })[0];
      return isCloudId(account.u) && old && (
        old.role !== account.role || old.disabled !== account.disabled ||
        old.approvalStatus !== account.approvalStatus
      );
    });
    return Promise.all(changes.map(function (account) {
      if (isAdmin(account)) return Promise.resolve();
      return supabaseClient.rpc("admin_update_profile_access", {
        target_user: account.u,
        new_role: account.role,
        is_disabled: account.disabled === true,
        coach_status: account.approvalStatus || null
      }).then(function (result) { checkCloudWrite(result, "Could not update account access"); });
    }));
  }
  function syncCloudKey(key, next, previous) {
    if (key === "cr_members") return syncMemberProfiles(next, previous);
    if (key === "cr_progress") return syncTrainingPlans(next, previous);
    if (key === "cr_events") return syncRaceEvents(next, previous);
    if (key === "cr_coach_notes") return syncCoachNotes(next);
    if (key === "cr_admin_audit") return syncAdminAudit(next, previous);
    if (key === "cr_singlet_titles") return syncSingletNames(next, previous);
    if (key === "cr_singlet_meta") return syncSingletMetadata(next, previous);
    if (key === "cr_singlet_designs") return syncSingletDesigns(next, previous);
    if (key === "cr_users") return syncProfileAccess(next, previous);
    return Promise.resolve();
  }
  function queueCloudWrite(key, next, previous) {
    if (!activeSession || !cloudReady) return;
    var owner = activeSession.user.id;
    var version = ++cloudSyncVersion;
    var allPending = readPendingCloudWrites();
    if (!allPending[owner] || typeof allPending[owner] !== "object") allPending[owner] = {};
    var pendingEntry = { version: version, previous: previous };
    if (key === "cr_singlet_designs") {
      pendingEntry.nextFromCache = true;
      pendingEntry.previous = (previous || []).map(function (design) {
        return { id: design.id, objectPath: design.objectPath };
      });
    } else pendingEntry.next = next;
    allPending[owner][key] = pendingEntry;
    var pendingSaved = writePendingCloudWrites(allPending);
    if (!pendingSaved) {
      setCloudSyncStatus("Changes are saved on this browser, but could not be queued for Supabase sync.", true);
    } else {
      setCloudSyncStatus("Syncing changes to Supabase...", false);
    }
    cloudSyncQueue = cloudSyncQueue.then(function () {
      if (!activeSession || activeSession.user.id !== owner) throw new Error("The signed-in account changed before sync completed.");
      return syncCloudKey(key, next, previous);
    }).then(function () {
      var currentPending = readPendingCloudWrites();
      if (currentPending[owner] && currentPending[owner][key] &&
          currentPending[owner][key].version === version) {
        delete currentPending[owner][key];
        if (!Object.keys(currentPending[owner]).length) delete currentPending[owner];
        writePendingCloudWrites(currentPending);
      }
      if (activeSession && activeSession.user.id === owner) {
        var remainingWrites = readPendingCloudWrites()[owner];
        setCloudSyncStatus(
          remainingWrites && Object.keys(remainingWrites).length
            ? "Some changes are still waiting to sync to Supabase."
            : "Changes synced to Supabase.",
          !!(remainingWrites && Object.keys(remainingWrites).length)
        );
      }
      return true;
    }).catch(function (error) {
      if (activeSession && activeSession.user.id === owner) {
        setCloudSyncStatus(pendingSaved
          ? "Saved on this browser. Supabase sync failed; your changes will retry next time you sign in."
          : "Saved on this browser, but could not queue the change for retry. Keep this page open and try again.", true);
      }
      console.error("Supabase data sync failed for " + key + ":", error);
      return false;
    });
    return cloudSyncQueue;
  }
  var MAX_SINGLET_DESIGNS = 20, MAX_SINGLET_IMAGE_DATA_LENGTH = 1000000, MAX_SINGLET_TOTAL_DATA_LENGTH = 3000000;
  function isValidSingletDesign(design) {
    var image = design && typeof design.image === "string" ? design.image : "";
    var localImage = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image);
    var cloudImage = typeof SUPABASE_URL === "string" && design &&
      typeof design.objectPath === "string" && design.objectPath === design.id + ".jpg" &&
      image === SUPABASE_URL + "/storage/v1/object/public/singlet-designs/" + design.objectPath;
    return !!design && typeof design.id === "string" && /^singlet-[a-z0-9-]{1,100}$/.test(design.id) &&
      typeof design.title === "string" && design.title.length > 0 && design.title.length <= 60 &&
      image.length <= MAX_SINGLET_IMAGE_DATA_LENGTH && (localImage || cloudImage) &&
      Number.isFinite(Number(design.createdAt)) && Number(design.createdAt) >= 0 &&
      Number(design.createdAt) <= 8640000000000000;
  }
  function singletImageDataLength(designs) {
    return designs.reduce(function (total, design) { return total + design.image.length; }, 0);
  }
  var SINGLET_NAME_IDS = ["crt-singlet-teal", "crt-singlet-blue"];
  var SINGLET_CATEGORIES = ["Team kit", "Race day", "Training", "Special edition"];
  function isValidSingletNameOverrides(overrides) {
    if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) return false;
    var ids = Object.keys(overrides);
    return ids.length <= SINGLET_NAME_IDS.length && ids.every(function (id) {
      return SINGLET_NAME_IDS.indexOf(id) > -1 && typeof overrides[id] === "string" &&
        overrides[id].trim().length > 0 && overrides[id].length <= 60;
    });
  }
  function isValidSingletMetadata(metadata) {
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return false;
    var ids = Object.keys(metadata);
    return ids.length <= MAX_SINGLET_DESIGNS + SINGLET_NAME_IDS.length && ids.every(function (id) {
        if (SINGLET_NAME_IDS.indexOf(id) < 0 && !/^singlet-[a-z0-9-]{1,100}$/.test(id)) return false;
        var item = metadata[id];
        if (!item || typeof item !== "object" || Array.isArray(item)) return false;
        var keys = Object.keys(item);
        return keys.length > 0 && keys.every(function (key) {
          return key === "category" || key === "featured";
        }) && (item.category === undefined || SINGLET_CATEGORIES.indexOf(item.category) > -1) &&
          (item.featured === undefined || typeof item.featured === "boolean");
    });
  }
  var singletDesigns = [], singletNameOverrides = {}, singletMetadata = {};
  var singletLoadError = "", singletTitleLoadError = "", singletMetadataLoadError = "";
  try {
    var storedSingletDesigns = localStorage.getItem("cr_singlet_designs");
    if (storedSingletDesigns) {
      var parsedSingletDesigns = JSON.parse(storedSingletDesigns);
      if (!Array.isArray(parsedSingletDesigns) || parsedSingletDesigns.length > MAX_SINGLET_DESIGNS ||
          !parsedSingletDesigns.every(isValidSingletDesign) ||
          singletImageDataLength(parsedSingletDesigns) > MAX_SINGLET_TOTAL_DATA_LENGTH) {
        throw new Error("Saved singlet designs are invalid.");
      }
      singletDesigns = parsedSingletDesigns;
    }
  } catch (error) {
    singletLoadError = "Saved singlet designs could not be loaded from this browser.";
  }
  try {
    var storedSingletTitles = localStorage.getItem("cr_singlet_titles");
    if (storedSingletTitles) {
      var parsedSingletTitles = JSON.parse(storedSingletTitles);
      if (!isValidSingletNameOverrides(parsedSingletTitles)) throw new Error("Saved singlet names are invalid.");
      singletNameOverrides = parsedSingletTitles;
    }
  } catch (error) {
    singletTitleLoadError = "Saved singlet names could not be loaded from this browser.";
  }
  try {
    var storedSingletMetadata = localStorage.getItem("cr_singlet_meta");
    if (storedSingletMetadata) {
      var parsedSingletMetadata = JSON.parse(storedSingletMetadata);
      if (!isValidSingletMetadata(parsedSingletMetadata)) throw new Error("Saved singlet settings are invalid.");
      singletMetadata = parsedSingletMetadata;
    }
  } catch (error) {
    singletMetadataLoadError = "Singlet categories and featured settings could not be loaded from this browser.";
  }
  function setSingletGalleryStatus(text) {
    $("singletGalleryStatus").textContent = text || "";
    $("singletGalleryStatus").hidden = !text;
  }
  function updateSingletMetadata(id, changes, action, detail, status) {
    if (!isAdmin(who())) {
      setSingletGalleryStatus("Only the administrator can update singlet settings.");
      return false;
    }
    if (singletMetadataLoadError) {
      setSingletGalleryStatus("Saved singlet settings could not be loaded. Reload before editing.");
      return false;
    }
    var nextMetadata = Object.assign({}, singletMetadata);
    nextMetadata[id] = Object.assign({}, nextMetadata[id] || {}, changes);
    if (!isValidSingletMetadata(nextMetadata)) {
      setSingletGalleryStatus("These singlet settings are not valid. No changes were made.");
      return false;
    }
    if (!save("cr_singlet_meta", nextMetadata)) {
      setSingletGalleryStatus("Could not save these singlet settings. No changes were made.");
      return false;
    }
    singletMetadata = nextMetadata;
    singletMetadataLoadError = "";
    renderSingletGallery();
    setSingletGalleryStatus(status);
    if (!recordAdminAction(action, detail)) {
      $("singletGalleryStatus").textContent += " Audit history could not be saved.";
    }
    return true;
  }
  function renderSingletGallery() {
    var admin = isAdmin(who()), gallery = $("singletGallery");
    $("singletAdminUpload").hidden = !admin;
    $("singletBackToAdmin").hidden = !admin;
    setSingletGalleryStatus(singletLoadError || singletTitleLoadError || singletMetadataLoadError);
    gallery.innerHTML = "";
    var designs = [
      {
        id: "crt-singlet-teal",
        title: singletNameOverrides["crt-singlet-teal"] || "Teal Constant Running Singlet",
        image: "assets/singlets/crt-singlet-teal.jpg",
        caption: "Original team design"
      },
      {
        id: "crt-singlet-blue",
        title: singletNameOverrides["crt-singlet-blue"] || "Blue Constant Running Singlet",
        image: "assets/singlets/crt-singlet-blue.jpg",
        caption: "Original team design"
      }
    ];
    singletDesigns.slice().sort(function (a, b) { return b.createdAt - a.createdAt; }).forEach(function (design) {
      designs.push({
        id: design.id,
        title: design.title,
        image: design.image,
        caption: "Posted " + new Date(design.createdAt).toLocaleDateString(),
        uploaded: true
      });
    });
    designs.forEach(function (design, index) {
      var metadata = singletMetadata[design.id] || {};
      design.category = metadata.category || SINGLET_CATEGORIES[0];
      design.featured = metadata.featured === true;
      design.displayOrder = index;
    });
    designs.sort(function (a, b) {
      return Number(b.featured) - Number(a.featured) || a.displayOrder - b.displayOrder;
    });
    var query = $("singletSearch").value.trim().toLocaleLowerCase();
    var selectedCategory = $("singletCategoryFilter").value;
    var visibleDesigns = designs.filter(function (design) {
      var searchable = (design.title + " " + design.category + " " + design.caption).toLocaleLowerCase();
      return (!query || searchable.indexOf(query) > -1) &&
        (!selectedCategory || design.category === selectedCategory);
    });
    $("singletResultCount").textContent = "Showing " + visibleDesigns.length + " of " +
      designs.length + (designs.length === 1 ? " design" : " designs");
    $("singletEmptyState").hidden = visibleDesigns.length > 0;
    visibleDesigns.forEach(function (design) {
      var card = el("article", "singlet-card");
      card.setAttribute("role", "listitem");
      var frame = el("div", "singlet-image-frame"), image = el("img");
      image.src = design.image;
      image.alt = design.title;
      image.loading = "lazy";
      frame.appendChild(image);
      var copy = el("div", "singlet-card-copy");
      copy.appendChild(el("h3", "", design.title));
      var badges = el("div", "singlet-card-badges");
      badges.appendChild(el("span", "singlet-category-badge", design.category));
      if (design.featured) badges.appendChild(el("span", "singlet-featured-badge", "Featured"));
      copy.appendChild(badges);
      copy.appendChild(el("p", "singlet-card-caption", design.caption));
      if (admin) {
        var management = el("div", "singlet-card-management");
        var categoryLabel = el("label", "singlet-card-category");
        categoryLabel.appendChild(el("span", "", "Category"));
        var categorySelect = el("select");
        categorySelect.setAttribute("aria-label", "Category for " + design.title);
        SINGLET_CATEGORIES.forEach(function (category) {
          var option = el("option", "", category);
          option.value = category;
          categorySelect.appendChild(option);
        });
        categorySelect.value = design.category;
        categorySelect.addEventListener("change", function () {
          updateSingletMetadata(
            design.id,
            { category: categorySelect.value },
            "Changed singlet category",
            design.title + " to " + categorySelect.value,
            "Singlet category updated."
          );
        });
        categoryLabel.appendChild(categorySelect);
        management.appendChild(categoryLabel);
        var featureButton = el("button", "singlet-feature-toggle", design.featured ? "Featured" : "Feature design");
        featureButton.type = "button";
        featureButton.setAttribute("aria-pressed", design.featured ? "true" : "false");
        featureButton.addEventListener("click", function () {
          var featured = !design.featured;
          updateSingletMetadata(
            design.id,
            { featured: featured },
            featured ? "Featured singlet design" : "Unfeatured singlet design",
            design.title,
            featured ? "Design featured at the top of the gallery." : "Design removed from featured designs."
          );
        });
        management.appendChild(featureButton);
        copy.appendChild(management);
        var actions = el("div", "singlet-card-actions");
        var editButton = el("button", "singlet-edit-name", "Edit name");
        editButton.type = "button";
        var editForm = el("form", "singlet-name-edit"), nameInput = el("input");
        nameInput.type = "text";
        nameInput.value = design.title;
        nameInput.maxLength = 60;
        nameInput.setAttribute("aria-label", "Name for " + design.title);
        var saveName = el("button", "singlet-name-save", "Save name");
        saveName.type = "submit";
        var cancelEdit = el("button", "singlet-name-cancel", "Cancel");
        cancelEdit.type = "button";
        var editActions = el("div", "singlet-name-edit-actions");
        editActions.appendChild(saveName);
        editActions.appendChild(cancelEdit);
        editForm.hidden = true;
        editForm.appendChild(nameInput);
        editForm.appendChild(editActions);
        editButton.addEventListener("click", function () {
          editButton.hidden = true;
          editForm.hidden = false;
          nameInput.focus();
          nameInput.select();
        });
        cancelEdit.addEventListener("click", function () {
          nameInput.value = design.title;
          editForm.hidden = true;
          editButton.hidden = false;
          editButton.focus();
        });
        editForm.addEventListener("submit", function (event) {
          event.preventDefault();
          if (!isAdmin(who())) {
            setSingletGalleryStatus("Only the administrator can edit singlet names.");
            return;
          }
          if (!design.uploaded && singletTitleLoadError) {
            setSingletGalleryStatus("Saved singlet names could not be loaded. Reload before editing.");
            return;
          }
          var nextTitle = nameInput.value.trim();
          if (!nextTitle) {
            setSingletGalleryStatus("Enter a name for this singlet.");
            nameInput.focus();
            return;
          }
          if (nextTitle.length > 60) {
            setSingletGalleryStatus("Singlet names must be 60 characters or fewer.");
            nameInput.focus();
            return;
          }
          if (nextTitle === design.title) {
            editForm.hidden = true;
            editButton.hidden = false;
            return;
          }
          if (design.uploaded) {
            var nextDesigns = singletDesigns.map(function (item) {
              return item.id === design.id ? Object.assign({}, item, { title: nextTitle }) : item;
            });
            if (!save("cr_singlet_designs", nextDesigns)) {
              setSingletGalleryStatus("Could not save this singlet name. No changes were made.");
              return;
            }
            singletDesigns = nextDesigns;
          } else {
            var nextTitles = Object.assign({}, singletNameOverrides);
            nextTitles[design.id] = nextTitle;
            if (!save("cr_singlet_titles", nextTitles)) {
              setSingletGalleryStatus("Could not save this singlet name. No changes were made.");
              return;
            }
            singletNameOverrides = nextTitles;
            singletTitleLoadError = "";
          }
          renderSingletGallery();
          setSingletGalleryStatus("Singlet name updated.");
          if (!recordAdminAction("Renamed singlet design", design.title + " to " + nextTitle)) {
            $("singletGalleryStatus").textContent += " Audit history could not be saved.";
          }
        });
        actions.appendChild(editButton);
        if (design.uploaded) {
          var remove = el("button", "singlet-remove", "Remove design");
          remove.type = "button";
          remove.addEventListener("click", function () {
            if (!isAdmin(who())) {
              setSingletGalleryStatus("Only the administrator can remove a posted design.");
              return;
            }
            if (!window.confirm("Remove this singlet design from the shared gallery?")) return;
            var nextDesigns = singletDesigns.filter(function (item) { return item.id !== design.id; });
            if (!save("cr_singlet_designs", nextDesigns)) {
              setSingletGalleryStatus("Could not remove this design. No changes were made.");
              return;
            }
            var nextMetadata = Object.assign({}, singletMetadata);
            delete nextMetadata[design.id];
            if (!save("cr_singlet_meta", nextMetadata)) {
              if (!save("cr_singlet_designs", singletDesigns)) {
                singletDesigns = nextDesigns;
                singletMetadataLoadError = "Singlet settings could not be fully updated.";
                renderSingletGallery();
                setSingletGalleryStatus("The design was removed but its settings could not be cleaned up. Reload and verify the gallery.");
              } else {
                setSingletGalleryStatus("Could not update singlet settings. The design was not removed.");
              }
              return;
            }
            singletDesigns = nextDesigns;
            singletMetadata = nextMetadata;
            singletLoadError = "";
            renderSingletGallery();
            setSingletGalleryStatus("Singlet design removed.");
            if (!recordAdminAction("Removed singlet design", design.title)) {
              $("singletGalleryStatus").textContent += " Audit history could not be saved.";
            }
          });
          actions.appendChild(remove);
        }
        copy.appendChild(actions);
        copy.appendChild(editForm);
      }
      card.appendChild(frame);
      card.appendChild(copy);
      gallery.appendChild(card);
    });
  }
  SINGLET_CATEGORIES.forEach(function (category) {
    var option = el("option", "", category);
    option.value = category;
    $("singletCategoryFilter").appendChild(option);
  });
  $("singletSearch").addEventListener("input", renderSingletGallery);
  $("singletCategoryFilter").addEventListener("change", renderSingletGallery);
  function isDisabled(u) { return !!u && u.disabled === true && !isAdmin(u); }
  function coachNoteFor(owner) {
    return Object.prototype.hasOwnProperty.call(coachNotes, owner) ? coachNotes[owner] : null;
  }
  function copyCoachNotes() {
    var copy = Object.create(null);
    Object.keys(coachNotes).forEach(function (owner) { copy[owner] = coachNotes[owner]; });
    return copy;
  }
  function hasAdmin() { return users.some(isAdmin); }
  function presencePrefix(owner) { return "cr_presence_" + encodeURIComponent(owner) + "_"; }
  function removePresence() {
    var key = presenceKey;
    presenceKey = "";
    presenceOwner = "";
    if (key) {
      try { localStorage.removeItem(key); } catch (e) { }
    }
  }
  function isActiveNow(owner) {
    var prefix = presencePrefix(owner), now = Date.now();
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (!key || key.indexOf(prefix) !== 0) continue;
        var lastSeen = Number(localStorage.getItem(key));
        if (Number.isFinite(lastSeen) && lastSeen > 0 && now - lastSeen >= 0 && now - lastSeen < 30000) return true;
        localStorage.removeItem(key);
        i--;
      }
    } catch (e) {
      return false;
    }
    return false;
  }
  function syncTeamPresenceIndicators() {
    Array.prototype.forEach.call(document.querySelectorAll("#tmGrid .tm[data-owner]"), function (card) {
      var active = isActiveNow(card.dataset.owner);
      card.classList.toggle("is-active", active);
      var status = card.querySelector(".tm-active-status");
      if (status) status.hidden = !active;
    });
    var onlineList = $("adminOnlineUsers"), onlineCount = $("adminOnlineCount");
    if (!onlineList || !onlineCount) return;
    var onlineAccounts = users.filter(function (account) {
      return !isAdmin(account) && !isDisabled(account) && isActiveNow(account.u);
    });
    onlineList.innerHTML = "";
    onlineCount.textContent = onlineAccounts.length + " online";
    if (!onlineAccounts.length) {
      onlineList.appendChild(el("p", "admin-online-empty", "No teammates are online in this browser right now."));
      return;
    }
    onlineAccounts.forEach(function (account) {
      var profile = memberFor(account.u), chip = el("span", "admin-online-member");
      chip.appendChild(el("span", "admin-online-dot"));
      chip.appendChild(el("span", "", profile && profile.name || account.display || account.u));
      if (profile && profile.role) chip.appendChild(el("small", "admin-online-role", profile.role));
      onlineList.appendChild(chip);
    });
  }
  function updatePresence() {
    var account = who();
    if (!account || isAdmin(account) || document.visibilityState === "hidden") {
      removePresence();
      syncTeamPresenceIndicators();
      return;
    }
    if (presenceOwner !== account.u) removePresence();
    if (!presenceKey) {
      presenceOwner = account.u;
      presenceKey = presencePrefix(account.u) + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    }
    try {
      localStorage.setItem(presenceKey, String(Date.now()));
    } catch (e) {
      removePresence();
    }
    syncTeamPresenceIndicators();
  }
  window.setInterval(updatePresence, 10000);
  document.addEventListener("visibilitychange", updatePresence);
  window.addEventListener("pagehide", removePresence);
  window.addEventListener("pageshow", updatePresence);
  window.addEventListener("storage", function (event) {
    if (event.key === "cr_singlet_designs") {
      try {
        var storedDesigns = JSON.parse(event.newValue || "[]");
        if (!Array.isArray(storedDesigns) || storedDesigns.length > MAX_SINGLET_DESIGNS ||
            !storedDesigns.every(isValidSingletDesign) ||
            singletImageDataLength(storedDesigns) > MAX_SINGLET_TOTAL_DATA_LENGTH) {
          throw new Error("Saved singlet designs are invalid.");
        }
        singletDesigns = storedDesigns;
        singletLoadError = "";
      } catch (error) {
        singletLoadError = "Singlet designs could not be refreshed from another tab.";
      }
      renderSingletGallery();
    }
    if (event.key === "cr_singlet_titles") {
      try {
        var storedTitles = JSON.parse(event.newValue || "{}");
        if (!isValidSingletNameOverrides(storedTitles)) throw new Error("Saved singlet names are invalid.");
        singletNameOverrides = storedTitles;
        singletTitleLoadError = "";
      } catch (error) {
        singletTitleLoadError = "Singlet names could not be refreshed from another tab.";
      }
      renderSingletGallery();
    }
    if (event.key === "cr_singlet_meta") {
      try {
        var storedMetadata = JSON.parse(event.newValue || "{}");
        if (!isValidSingletMetadata(storedMetadata)) throw new Error("Saved singlet settings are invalid.");
        singletMetadata = storedMetadata;
        singletMetadataLoadError = "";
      } catch (error) {
        singletMetadataLoadError = "Singlet settings could not be refreshed from another tab.";
      }
      renderSingletGallery();
    }
    if (event.key === "cr_coach_notes") {
      try {
        var storedNotes = JSON.parse(event.newValue || "{}");
        if (!storedNotes || typeof storedNotes !== "object" || Array.isArray(storedNotes)) throw new Error("Saved suggestions are not valid.");
        coachNotes = storedNotes;
        var signedInMember = who();
        if (signedInMember && !isAdmin(signedInMember)) renderMemberDashboard(signedInMember);
      } catch (error) {
        msg("adminDashboardErr", "Could not refresh coaching suggestions from another tab.");
      }
    }
    if (!event.key || event.key.indexOf("cr_presence_") === 0) syncTeamPresenceIndicators();
  });
  function hasPendingCoachRequest(account) {
    return account && account.requestedRole === "coach" && account.approvalStatus === "pending";
  }
  function accountAccessLabel(account) {
    if (isAdmin(account)) return "Admin";
    if (isDisabled(account)) return "Inactive · " + (account.role === "coach" ? "Coach" : "Member");
    if (account.role === "coach") return "Coach";
    if (hasPendingCoachRequest(account)) return "Member · Coach approval pending";
    if (account.requestedRole === "coach" && account.approvalStatus === "rejected") return "Member · Coach request denied";
    return "Member";
  }
  function can(m) { var u = who(); return !!u && (u.role === "admin" || m.owner === u.u); }
  function memberFor(owner) { return members.filter(function (member) { return member.owner === owner; })[0] || null; }
  function progressFor(owner) { return progressRecords.filter(function (record) { return record.owner === owner; })[0] || null; }
  function raceTimeLabel(seconds) {
    var hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds % 3600 / 60), remaining = seconds % 60;
    return hours
      ? hours + ":" + String(minutes).padStart(2, "0") + ":" + String(remaining).padStart(2, "0")
      : minutes + ":" + String(remaining).padStart(2, "0");
  }
  function localDateValue(date) {
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
  }
  function isValidDateValue(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    var parts = value.split("-").map(Number), date = new Date(parts[0], parts[1] - 1, parts[2]);
    return date.getFullYear() === parts[0] && date.getMonth() === parts[1] - 1 && date.getDate() === parts[2];
  }
  function isValidRaceGoal(goal) {
    var distanceKm = goal && Number(goal.distanceKm);
    return !!goal && typeof goal.name === "string" && !!goal.name.trim() &&
      isValidDateValue(goal.date) && Number.isFinite(distanceKm) &&
      distanceKm >= 0.01 && distanceKm <= 200;
  }
  function renderRaceEvents(account) {
    var list = $("raceEventsList"), entries = raceEvents.filter(function (record) { return record.owner === account.u; });
    list.innerHTML = "";
    entries.sort(function (a, b) { return b.eventDate.localeCompare(a.eventDate) || b.createdAt - a.createdAt; });
    $("raceEventsEmpty").hidden = entries.length > 0;
    entries.forEach(function (record) {
      var item = el("article", "race-event-item");
      var heading = el("div", "race-event-heading");
      var details = el("div", "race-event-copy");
      details.appendChild(el("strong", "", record.name));
      var date = new Date(record.eventDate + "T00:00:00");
      var eventDate = el("time", "race-event-date", isNaN(date.getTime()) ? record.eventDate : date.toLocaleDateString());
      eventDate.dateTime = record.eventDate;
      details.appendChild(eventDate);
      heading.appendChild(details);

      var remove = el("button", "race-event-remove", "Remove");
      remove.type = "button";
      remove.dataset.eventId = record.id;
      remove.setAttribute("aria-label", "Remove " + record.name + " result");
      heading.appendChild(remove);
      item.appendChild(heading);

      var distance = Number(record.distanceKm);
      var distanceLabel = Number.isFinite(distance) ? distance.toFixed(2).replace(/\.?0+$/, "") : "—";
      var stats = el("div", "race-event-stats");
      var distanceStat = el("div", "race-event-stat");
      distanceStat.appendChild(el("span", "", "Distance"));
      distanceStat.appendChild(el("strong", "", distanceLabel + " km"));
      var timeStat = el("div", "race-event-stat");
      timeStat.appendChild(el("span", "", "Finish time"));
      timeStat.appendChild(el("strong", "", raceTimeLabel(Number(record.timeSeconds))));
      stats.appendChild(distanceStat);
      stats.appendChild(timeStat);
      item.appendChild(stats);
      list.appendChild(item);
    });
  }
  function ensureMemberProfile(account) {
    if (!account || isAdmin(account) || members.some(function (member) { return member.owner === account.u; })) return true;
    var createdAt = Date.now();
    members.push({
      id: createdAt.toString(36), owner: account.u, name: account.display || account.u,
      role: "", bio: "", photo: "", createdAt: createdAt
    });
    if (!save("cr_members", members)) { members.pop(); return false; }
    return true;
  }
  function renderAccountOverview(member, plan, completed, total, nextWorkout, recent, weeklyWorkouts) {
    var goal = member.goalRace;
    var hasGoal = isValidRaceGoal(goal);
    $("overviewRaceName").textContent = hasGoal ? goal.name : "No race goal yet";
    $("goalRaceSummary").textContent = hasGoal ? "Edit race goal" : "Set a race goal";
    $("removeRaceGoal").hidden = !hasGoal;
    if (hasGoal) {
      var raceDate = new Date(goal.date + "T00:00:00"), today = new Date();
      today.setHours(0, 0, 0, 0);
      var daysUntil = Math.round((raceDate.getTime() - today.getTime()) / 86400000);
      var distanceLabel = Number(goal.distanceKm).toFixed(2).replace(/\.?0+$/, "") + " km";
      var details = [raceDate.toLocaleDateString(), distanceLabel];
      if (Number(goal.goalSeconds) > 0) details.push("Goal " + raceTimeLabel(Number(goal.goalSeconds)));
      details.push(daysUntil < 0 ? "Date passed" : daysUntil === 0 ? "Today" : daysUntil === 1 ? "Tomorrow" : daysUntil + " days to go");
      $("overviewRaceDetails").textContent = details.join(" · ");
      $("memberRaceStatValue").textContent = daysUntil < 0
        ? "Date passed"
        : daysUntil === 0 ? "Today" : daysUntil + " day" + (daysUntil === 1 ? "" : "s");
      $("memberRaceStatDetail").textContent = goal.name + " · " + raceDate.toLocaleDateString();
    } else {
      $("overviewRaceDetails").textContent = "Add a race goal to see it here.";
      $("memberRaceStatValue").textContent = "Not set";
      $("memberRaceStatDetail").textContent = "Add a race goal below.";
    }
    $("goalRaceName").value = hasGoal ? goal.name : "";
    $("goalRaceDate").value = hasGoal ? goal.date : "";
    $("goalRaceDistance").value = hasGoal ? String(goal.distanceKm) : "";
    var goalSeconds = hasGoal && Number(goal.goalSeconds) > 0 ? Number(goal.goalSeconds) : 0;
    $("goalRaceHours").value = goalSeconds ? String(Math.floor(goalSeconds / 3600)) : "";
    $("goalRaceMinutes").value = goalSeconds ? String(Math.floor(goalSeconds % 3600 / 60)) : "";
    $("goalRaceSeconds").value = goalSeconds ? String(goalSeconds % 60) : "";

    var hasPlan = !!plan && total > 0;
    var percent = hasPlan ? Math.round(completed / total * 100) : 0;
    $("overviewPlanName").textContent = hasPlan ? plan.title || "Training plan" : "No plan saved";
    $("overviewPlanSummary").textContent = hasPlan
      ? completed + " of " + total + " sessions complete (" + percent + "%)."
      : "Build a plan to track your training here.";
    $("overviewPlanProgress").hidden = !hasPlan;
    $("overviewPlanProgress").setAttribute("aria-valuenow", String(percent));
    $("overviewPlanMeter").style.width = percent + "%";
    $("memberWeekStatValue").textContent = String(weeklyWorkouts);
    $("memberWeekStatDetail").textContent = "Completed since Monday";
    $("memberPlanStatValue").textContent = hasPlan ? percent + "%" : "No plan";
    $("memberPlanStatDetail").textContent = hasPlan
      ? completed + " of " + total + " sessions complete"
      : "Build a plan to start tracking.";
    $("overviewNextWorkout").hidden = !hasPlan || !nextWorkout;
    $("overviewNextWorkout").textContent = nextWorkout
      ? "Next: Week " + nextWorkout.week + " · " + nextWorkout.day +
        (nextWorkout.date && planDateOnly(nextWorkout.date) ? " · " + planDateLabel(planDateOnly(nextWorkout.date)) : "") +
        " — " + nextWorkout.name
      : hasPlan ? "All planned workouts are complete." : "";
    $("overviewPlanAction").textContent = hasPlan ? "View workout checklist" : "Build a plan";
    $("overviewPlanAction").dataset.action = hasPlan ? "progress" : "build";

    var recentList = $("overviewRecentList");
    recentList.innerHTML = "";
    recent.sort(function (a, b) { return b.completedAt - a.completedAt; }).slice(0, 3).forEach(function (item) {
      var row = el("li");
      var workout = "Week " + item.week + " · " + item.day + " · " + item.name;
      var detail = Number.isFinite(Number(item.distanceKm)) && Number(item.distanceKm) > 0
        ? Number(item.distanceKm).toFixed(1) + " km · " : "";
      detail += dateLabel(item.completedAt);
      row.appendChild(el("strong", "", workout));
      row.appendChild(el("small", "", detail));
      recentList.appendChild(row);
    });
    $("overviewRecentEmpty").hidden = recentList.childElementCount > 0;
  }
  function renderMemberDashboard(account) {
    var member = account && !isAdmin(account) ? memberFor(account.u) : null;
    $("memberDashboard").hidden = !member;
    $("editMyProfile").hidden = !member;
    if (!member) return;

    var displayName = member.name || account.display || account.u;
    $("memberName").textContent = displayName;
    $("memberDashboardGreeting").textContent = "Welcome back, " + displayName + ". Your progress and next steps are here.";
    $("editMyProfile").setAttribute("aria-label", "Edit profile for " + displayName);
    var avatar = $("memberAvatar");
    avatar.innerHTML = "";
    if (member.photo) {
      var image = el("img", "", "");
      image.src = member.photo; image.alt = "";
      avatar.appendChild(image);
    } else avatar.textContent = initials(displayName);
    renderRaceEvents(account);

    var record = progressFor(account.u), plan = record && record.plan;
    var weeks = plan && Array.isArray(plan.weeks) ? plan.weeks : [];
    var now = new Date();
    var weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    weekStart.setDate(weekStart.getDate() - (weekStart.getDay() + 6) % 7);
    var completed = 0, total = 0, weeklyWorkouts = 0, firstIncompleteWeek = -1, nextWorkout = null, recent = [];
    weeks.forEach(function (week, weekIndex) {
      var workouts = Array.isArray(week.workouts) ? week.workouts : [];
      workouts.forEach(function (workout) {
        total++;
        if (workout.done) {
          completed++;
          var completedAt = Number(workout.completedAt) || 0;
          if (Number.isFinite(completedAt) && completedAt >= weekStart.getTime() && completedAt <= now.getTime()) {
            weeklyWorkouts++;
          }
          recent.push({
            week: week.number || weekIndex + 1,
            day: workout.day || "Workout",
            name: workout.name || "Training session",
            distanceKm: workout.distanceKm,
            date: workout.date || null,
            completedAt: completedAt
          });
        } else {
          if (firstIncompleteWeek === -1) firstIncompleteWeek = weekIndex;
          if (!nextWorkout) nextWorkout = {
            week: week.number || weekIndex + 1,
            day: workout.day || "Workout",
            name: workout.name || "Training session",
            date: workout.date || null,
            raceDay: !!workout.raceDay
          };
        }
      });
    });
    $("memberQuickPlan").textContent = plan && total ? "View training plan" : "Build a plan";
    renderAccountOverview(member, plan, completed, total, nextWorkout, recent, weeklyWorkouts);
    var suggestion = coachNoteFor(account.u);
    $("adminSuggestionTile").hidden = !suggestion || typeof suggestion.text !== "string" || !suggestion.text;
    if (!$("adminSuggestionTile").hidden) {
      $("adminSuggestionText").textContent = suggestion.text;
      $("adminSuggestionMeta").textContent = "From " + accountLabel(suggestion.actor) + " · " + dateLabel(suggestion.updatedAt);
    } else {
      $("adminSuggestionText").textContent = "";
      $("adminSuggestionMeta").textContent = "";
    }
    var list = $("memberProgressList");
    list.innerHTML = "";
    $("memberProgressErr").hidden = true;
    $("memberPlanTitle").hidden = !plan || !weeks.length;
    $("memberProgressTrack").hidden = !weeks.length;
    if (!weeks.length) {
      $("memberPlanTitle").textContent = "";
      $("memberProgressSummary").textContent = "No saved training plan yet.";
      $("memberProgressMeter").style.width = "0%";
      return;
    }

    $("memberPlanTitle").textContent = (plan.title || "Saved training plan") + (plan.baseRace ? " · Based on " + plan.baseRace : "");
    var percent = total ? Math.round(completed / total * 100) : 0;
    $("memberProgressSummary").textContent = completed + " of " + total + " sessions complete (" + percent + "%)";
    $("memberProgressMeter").style.width = percent + "%";
    weeks.forEach(function (week, weekIndex) {
      var workouts = Array.isArray(week.workouts) ? week.workouts : [];
      var weekDone = workouts.filter(function (workout) { return !!workout.done; }).length;
      var group = el("details", "progress-week");
      group.open = weekIndex === (firstIncompleteWeek === -1 ? 0 : firstIncompleteWeek);
      var startDate = planDateOnly(week.startDate), endDate = planDateOnly(week.endDate);
      var rangeLabel = startDate && endDate
        ? " · " + planDateLabel(startDate, { month: "short", day: "numeric" }) + " - " +
          planDateLabel(endDate, { month: "short", day: "numeric", year: "numeric" })
        : "";
      group.appendChild(el("summary", "", "Week " + (week.number || weekIndex + 1) + rangeLabel + " · " + weekDone + "/" + workouts.length + " sessions"));
      workouts.forEach(function (workout, workoutIndex) {
        var label = el("label", "progress-workout"), checkbox = el("input");
        checkbox.type = "checkbox"; checkbox.className = "progress-check"; checkbox.checked = !!workout.done;
        checkbox.dataset.weekIndex = String(weekIndex); checkbox.dataset.workoutIndex = String(workoutIndex);
        var workoutDate = workout.date && planDateOnly(workout.date);
        checkbox.setAttribute("aria-label", "Mark " + (workout.day || "workout") + " " +
          (workout.name || "session") + (workoutDate ? " on " + planDateLabel(workoutDate) : "") + " complete");
        var copy = el("span", "progress-workout-copy");
        copy.appendChild(el("strong", "", (workout.day || "Workout") +
          (workoutDate ? " · " + planDateLabel(workoutDate, { month: "short", day: "numeric" }) : "") +
          " · " + (workout.name || "Training session")));
        if (Number.isFinite(Number(workout.distanceKm))) copy.appendChild(el("small", "", Number(workout.distanceKm).toFixed(1) + " km"));
        label.appendChild(checkbox); label.appendChild(copy); group.appendChild(label);
      });
      list.appendChild(group);
    });
  }
  function renderTeamFeed(account) {
    var visible = !!guestView || (!!account && !isAdmin(account));
    $("teamFeed").hidden = true;
    if (!visible) return;
    var feed = $("teamFeedList"), posts = [];
    feed.innerHTML = "";
    progressRecords.forEach(function (record) {
      if (account && record.owner === account.u) return;
      if (isDisabled(users.filter(function (user) { return user.u === record.owner; })[0])) return;
      var plan = record.plan;
      if (!plan || !Array.isArray(plan.weeks)) return;
      var member = memberFor(record.owner), accountRecord = users.filter(function (user) { return user.u === record.owner; })[0];
      var name = member && member.name || accountRecord && (accountRecord.display || accountRecord.u) || record.owner;
      plan.weeks.forEach(function (week, weekIndex) {
        (Array.isArray(week.workouts) ? week.workouts : []).forEach(function (workout) {
          if (!workout.done) return;
          posts.push({
            name: name, workout: workout.name || "Training session", day: workout.day || "Workout",
            week: week.number || weekIndex + 1, distanceKm: workout.distanceKm, completedAt: Number(workout.completedAt) || 0
          });
        });
      });
    });
    posts.sort(function (a, b) { return b.completedAt - a.completedAt; });
    if (!posts.length) return;
    $("teamFeed").hidden = false;
    posts.slice(0, 12).forEach(function (post) {
      var item = el("article", "team-post"), avatar = el("div", "team-post-avatar", initials(post.name));
      var copy = el("div", "team-post-copy");
      copy.appendChild(el("p", "", post.name + " completed " + post.workout));
      var detail = "Week " + post.week + " · " + post.day;
      if (Number.isFinite(Number(post.distanceKm))) detail += " · " + Number(post.distanceKm).toFixed(1) + " km";
      copy.appendChild(el("small", "", detail + " · " + dateLabel(post.completedAt)));
      item.appendChild(avatar); item.appendChild(copy); feed.appendChild(item);
    });
  }
  function msg(id, t) { $(id).textContent = t || ""; $(id).hidden = !t; }
  function dateLabel(value) { return value > 0 ? new Date(value).toLocaleDateString() : "Not recorded"; }
  function initials(name) {
    return String(name || "").trim().split(/\s+/).slice(0, 2).map(function (part) { return part.charAt(0); }).join("").toUpperCase() || "?";
  }
  function addCell(row, text, label) {
    var cell = el("td", "", text);
    if (label) cell.setAttribute("data-label", label);
    row.appendChild(cell);
    return cell;
  }
  function recordAdminAction(action, details) {
    var account = who();
    if (!isAdmin(account)) return false;
    var id = newCloudId();
    if (!id) return false;
    var next = adminAudit.slice();
    next.unshift({
      id: id,
      at: Date.now(),
      actor: account.u,
      action: action,
      details: details || ""
    });
    next = next.slice(0, 100);
    if (!save("cr_admin_audit", next)) return false;
    adminAudit = next;
    renderAdminAudit();
    return true;
  }
  function renderAdminAudit() {
    var rows = $("adminAuditRows");
    if (!rows) return;
    rows.innerHTML = "";
    adminAudit.forEach(function (entry) {
      var row = el("tr");
      addCell(row, dateLabel(entry.at), "When");
      addCell(row, String(accountLabel(entry.actor)), "Administrator");
      addCell(row, String(entry.action || "Admin action"), "Action");
      addCell(row, String(entry.details || ""), "Details");
      rows.appendChild(row);
    });
    if (!adminAudit.length) {
      var emptyRow = el("tr"), emptyCell = addCell(emptyRow, "No administrative actions have been recorded.");
      emptyCell.colSpan = 4;
      emptyCell.className = "admin-empty";
      rows.appendChild(emptyRow);
    }
  }
  function showAdminRunnerDetails(runner) {
    if (!isAdmin(who()) || !runner) return;
    var dialog = $("adminRunnerDialog"), planBox = $("adminRunnerPlan");
    $("adminRunnerTitle").textContent = runner.displayName;
    var summary = [];
    if (runner.goal) {
      summary.push(runner.goal.name + " · " + runner.raceDate.toLocaleDateString());
      if (Number(runner.goal.distanceKm) > 0) summary.push(Number(runner.goal.distanceKm).toFixed(2).replace(/\.?0+$/, "") + " km");
      if (Number(runner.goal.goalSeconds) > 0) summary.push("Goal " + raceTimeLabel(Number(runner.goal.goalSeconds)));
    } else summary.push("No upcoming race goal saved.");
    $("adminRunnerSummary").textContent = summary.join(" · ");
    $("adminCoachNoteForm").dataset.owner = runner.username;
    var existingNote = coachNoteFor(runner.username);
    $("adminCoachNote").value = existingNote && existingNote.text || "";
    msg("adminCoachNoteStatus", "");
    planBox.innerHTML = "";
    if (!runner.plan || !Array.isArray(runner.plan.weeks) || !runner.plan.weeks.length) {
      planBox.appendChild(el("p", "note", "No saved training plan."));
    } else {
      var completed = 0, total = 0;
      runner.plan.weeks.forEach(function (week, weekIndex) {
        var group = el("section", "admin-review-week");
        group.appendChild(el("h3", "", "Week " + (week.number || weekIndex + 1) + (week.status ? " · " + week.status : "")));
        var list = el("ul", "admin-review-workouts");
        (Array.isArray(week.workouts) ? week.workouts : []).forEach(function (workout) {
          total++;
          if (workout.done) completed++;
          var label = (workout.done ? "Completed" : "Not completed") + " · " +
            (workout.day || "Workout") + " · " + (workout.name || "Training session");
          var plannedDate = workout.date && planDateOnly(workout.date);
          if (plannedDate) label += " · Planned " + planDateLabel(plannedDate);
          if (Number.isFinite(Number(workout.distanceKm))) label += " · " + Number(workout.distanceKm).toFixed(1) + " km";
          if (workout.done && Number(workout.completedAt) > 0) label += " · " + dateLabel(Number(workout.completedAt));
          list.appendChild(el("li", "", label));
        });
        group.appendChild(list);
        planBox.appendChild(group);
      });
      planBox.insertBefore(el("p", "note", (runner.plan.title || "Training plan") + " · " + completed + " of " + total + " sessions complete."), planBox.firstChild);
    }
    var results = raceEvents.filter(function (event) { return event.owner === runner.username; })
      .sort(function (a, b) { return String(b.eventDate || "").localeCompare(String(a.eventDate || "")); }).slice(0, 5);
    if (results.length) {
      planBox.appendChild(el("h3", "", "Recent race results"));
      var resultList = el("ul", "admin-review-workouts");
      results.forEach(function (event) {
        var km = Number(event.distanceKm);
        resultList.appendChild(el("li", "", event.name + " · " +
          (Number.isFinite(km) ? km.toFixed(2).replace(/\.?0+$/, "") + " km" : "distance unavailable") +
          " · " + raceTimeLabel(Number(event.timeSeconds)) + " · " + event.eventDate));
      });
      planBox.appendChild(resultList);
    }
    dialog.showModal();
  }
  function renderAdminTeamProgress() {
    var rows = $("adminTeamProgressRows"), now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var weekStart = new Date(today.getTime());
    weekStart.setDate(weekStart.getDate() - (weekStart.getDay() + 6) % 7);
    var weekEnd = new Date(weekStart.getTime());
    weekEnd.setDate(weekEnd.getDate() + 7);
    var trendStart = new Date(today.getTime());
    trendStart.setDate(trendStart.getDate() - 6);
    var trendDays = [];
    for (var trendOffset = 0; trendOffset < 7; trendOffset++) {
      var trendDate = new Date(trendStart.getTime());
      trendDate.setDate(trendDate.getDate() + trendOffset);
      trendDays.push({ date: trendDate, key: localDateValue(trendDate), count: 0 });
    }
    var trendDaysByKey = {};
    trendDays.forEach(function (day) { trendDaysByKey[day.key] = day; });
    var activePlans = 0, weeklyWorkouts = 0, upcomingRaces = 0, planProgressTotal = 0, planProgressCount = 0;
    var runners = users.filter(function (account) { return !isAdmin(account) && !isDisabled(account); }).map(function (account) {
      var member = memberFor(account.u), record = progressFor(account.u);
      var plan = record && record.plan;
      var weeks = plan && Array.isArray(plan.weeks) ? plan.weeks : [];
      var total = 0, completed = 0, lastWorkout = null;
      weeks.forEach(function (week) {
        var workouts = Array.isArray(week.workouts) ? week.workouts : [];
        workouts.forEach(function (workout) {
          total++;
          if (!workout.done) return;
          completed++;
          var completedAt = Number(workout.completedAt);
          if (!Number.isFinite(completedAt) || completedAt <= 0 || completedAt > now.getTime()) return;
          if (completedAt >= weekStart.getTime() && completedAt < weekEnd.getTime()) weeklyWorkouts++;
          var completedDay = trendDaysByKey[localDateValue(new Date(completedAt))];
          if (completedDay) completedDay.count++;
          if (!lastWorkout || completedAt > lastWorkout.completedAt) {
            lastWorkout = { name: workout.name || "Training session", completedAt: completedAt };
          }
        });
      });
      if (total > 0) {
        planProgressTotal += completed / total * 100;
        planProgressCount++;
        if (total > completed) activePlans++;
      }

      var goal = member && isValidRaceGoal(member.goalRace) ? member.goalRace : null;
      var raceDate = goal ? new Date(goal.date + "T00:00:00") : null;
      var daysUntil = raceDate ? Math.round((raceDate.getTime() - today.getTime()) / 86400000) : null;
      if (goal && daysUntil >= 0) upcomingRaces++;

      var displayName = String((member && member.name) || account.display || account.u || "Runner");
      var username = String(account.u || "");
      var goalName = goal ? goal.name : "";
      var planTitle = plan && total ? String(plan.title || "Saved training plan") : "";
      return {
        account: account,
        displayName: displayName,
        username: username,
        goal: goal,
        raceDate: raceDate,
        daysUntil: daysUntil,
        plan: plan,
        planTitle: planTitle,
        total: total,
        completed: completed,
        lastWorkout: lastWorkout,
        searchText: [displayName, username, goalName, planTitle].join(" ").toLowerCase()
      };
    });

    $("adminActivePlanCount").textContent = String(activePlans);
    $("adminWeeklyWorkoutCount").textContent = String(weeklyWorkouts);
    $("adminUpcomingRaceCount").textContent = String(upcomingRaces);
    $("adminAveragePlanProgress").textContent = planProgressCount
      ? Math.round(planProgressTotal / planProgressCount) + "%"
      : "0%";
    var trendTotal = trendDays.reduce(function (total, day) { return total + day.count; }, 0);
    var trendMax = trendDays.reduce(function (maximum, day) { return Math.max(maximum, day.count); }, 0);
    var trendChart = $("adminWorkoutTrend");
    trendChart.innerHTML = "";
    trendDays.forEach(function (day) {
      var weekday = day.date.toLocaleDateString(undefined, { weekday: "short" });
      var dayColumn = el("div", "admin-workout-day");
      dayColumn.setAttribute("aria-hidden", "true");
      dayColumn.appendChild(el("span", "admin-workout-day-count", String(day.count)));
      var barWrap = el("span", "admin-workout-bar-wrap"), bar = el("span", "admin-workout-bar");
      bar.style.height = day.count ? Math.max(10, Math.round(day.count / trendMax * 100)) + "%" : "3px";
      barWrap.appendChild(bar);
      dayColumn.appendChild(barWrap);
      dayColumn.appendChild(el("span", "admin-workout-day-label", weekday));
      trendChart.appendChild(dayColumn);
    });
    $("adminWorkoutTrendCount").textContent = trendTotal + " workout" + (trendTotal === 1 ? "" : "s");
    trendChart.setAttribute("aria-label", "Completed workouts over the last seven days: " +
      trendDays.map(function (day) { return day.date.toLocaleDateString() + ", " + day.count; }).join("; "));
    var busiestDay = trendDays.reduce(function (busiest, day) {
      return day.count > busiest.count ? day : busiest;
    }, trendDays[0]);
    $("adminWorkoutTrendSummary").textContent = trendTotal
      ? trendTotal + " completed in the last seven days. Busiest day: " + busiestDay.date.toLocaleDateString(undefined, { weekday: "long" }) +
        " (" + busiestDay.count + ")."
      : "No completed workouts logged in the last seven days.";

    var followUps = [];
    runners.forEach(function (runner) {
      if (runner.goal && runner.daysUntil >= 0 && runner.daysUntil <= 14) {
        followUps.push({
          runner: runner,
          reason: runner.goal.name + " is " + (runner.daysUntil === 0 ? "today" : runner.daysUntil + " days away") + ".",
          priority: runner.daysUntil
        });
      }
      if (runner.total > runner.completed &&
          (!runner.lastWorkout || now.getTime() - runner.lastWorkout.completedAt >= 14 * 86400000)) {
        followUps.push({
          runner: runner,
          reason: runner.lastWorkout ? "No completed workout in the last 14 days." : "No workouts logged yet.",
          priority: 100 + (runner.lastWorkout ? 1 : 0)
        });
      }
    });
    followUps.sort(function (a, b) { return a.priority - b.priority || a.runner.displayName.localeCompare(b.runner.displayName); });
    $("adminFollowUpCount").textContent = String(followUps.length);
    var followUpList = $("adminFollowUpList");
    followUpList.innerHTML = "";
    followUps.slice(0, 8).forEach(function (item) {
      var row = el("div", "admin-update-row"), copy = el("span", "admin-list-copy");
      copy.appendChild(el("strong", "", item.runner.displayName));
      copy.appendChild(el("small", "", item.reason));
      var review = el("button", "table-action", "Review");
      review.type = "button";
      review.addEventListener("click", function () { showAdminRunnerDetails(item.runner); });
      row.appendChild(copy);
      row.appendChild(review);
      followUpList.appendChild(row);
    });
    if (!followUps.length) followUpList.appendChild(el("p", "admin-empty", "No follow-up reminders right now."));

    var sortMode = $("adminTeamSort").value;
    runners.sort(function (a, b) {
      if (sortMode === "name") return a.displayName.localeCompare(b.displayName);
      if (sortMode === "progress") {
        var aProgress = a.total ? a.completed / a.total : -1;
        var bProgress = b.total ? b.completed / b.total : -1;
        return bProgress - aProgress || a.displayName.localeCompare(b.displayName);
      }
      if (sortMode === "activity") {
        var aActivity = a.lastWorkout ? a.lastWorkout.completedAt : 0;
        var bActivity = b.lastWorkout ? b.lastWorkout.completedAt : 0;
        return bActivity - aActivity || a.displayName.localeCompare(b.displayName);
      }
      var aUpcoming = !!a.goal && a.daysUntil >= 0, bUpcoming = !!b.goal && b.daysUntil >= 0;
      if (aUpcoming && bUpcoming && a.daysUntil !== b.daysUntil) return a.daysUntil - b.daysUntil;
      if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });
    var query = $("adminTeamSearch").value.trim().toLowerCase();
    var visibleCount = 0;
    rows.innerHTML = "";
    runners.forEach(function (runner) {
      if (query && runner.searchText.indexOf(query) === -1) return;
      visibleCount++;
      var row = el("tr"), runnerCell = el("td");
      runnerCell.setAttribute("data-label", "Runner");
      runnerCell.appendChild(el("strong", "admin-team-runner-name", runner.displayName));
      if (runner.username && runner.username.toLowerCase() !== runner.displayName.toLowerCase()) {
        runnerCell.appendChild(el("small", "", "@" + runner.username));
      }
      row.appendChild(runnerCell);

      var raceCell = el("td");
      raceCell.setAttribute("data-label", "Next race");
      if (runner.goal && runner.daysUntil >= 0) {
        raceCell.appendChild(el("strong", "", runner.goal.name));
        var countdown = runner.daysUntil === 0 ? "Today" : runner.daysUntil === 1 ? "Tomorrow" : runner.daysUntil + " days to go";
        raceCell.appendChild(el("span", "admin-status-badge admin-status-race", countdown));
        raceCell.appendChild(el("small", "", runner.raceDate.toLocaleDateString()));
      } else if (runner.goal) {
        raceCell.appendChild(el("strong", "admin-team-muted", "No upcoming race"));
        raceCell.appendChild(el("small", "", "Past goal: " + runner.goal.name + " · " + runner.raceDate.toLocaleDateString()));
      } else {
        raceCell.appendChild(el("span", "admin-team-muted", "No upcoming goal"));
      }
      row.appendChild(raceCell);

      var planCell = el("td");
      planCell.setAttribute("data-label", "Training plan");
      if (runner.total > 0) {
        var percent = Math.round(runner.completed / runner.total * 100);
        var planSummary = el("div", "admin-team-plan");
        planSummary.appendChild(el("strong", "", runner.planTitle));
        planSummary.appendChild(el("small", "", runner.completed + " of " + runner.total + " sessions · " + percent + "%"));
        var progress = el("div", "admin-team-plan-track"), meter = el("span");
        progress.setAttribute("role", "progressbar");
        progress.setAttribute("aria-label", runner.displayName + " training plan completion");
        progress.setAttribute("aria-valuemin", "0");
        progress.setAttribute("aria-valuemax", "100");
        progress.setAttribute("aria-valuenow", String(percent));
        meter.style.width = percent + "%";
        progress.appendChild(meter);
        planSummary.appendChild(progress);
        planCell.appendChild(planSummary);
      } else {
        planCell.appendChild(el("span", "admin-team-muted", "No saved plan"));
      }
      row.appendChild(planCell);

      var activityCell = el("td");
      activityCell.setAttribute("data-label", "Recent activity");
      if (runner.lastWorkout) {
        activityCell.appendChild(el("strong", "", runner.lastWorkout.name));
        activityCell.appendChild(el("small", "", "Completed " + dateLabel(runner.lastWorkout.completedAt)));
      } else {
        activityCell.appendChild(el("span", "admin-team-muted", "No completed workouts"));
      }
      row.appendChild(activityCell);
      var reviewCell = el("td"), reviewButton = el("button", "table-action", "Review plan");
      reviewCell.setAttribute("data-label", "Review");
      reviewButton.type = "button";
      reviewButton.addEventListener("click", function () { showAdminRunnerDetails(runner); });
      reviewCell.appendChild(reviewButton);
      row.appendChild(reviewCell);
      rows.appendChild(row);
    });
    if (!visibleCount) {
      var emptyRow = el("tr"), emptyCell = addCell(emptyRow, query
        ? "No runners match your search."
        : "No active runners yet. Progress appears here when members save training plans or race goals.");
      emptyCell.colSpan = 5;
      emptyCell.className = "admin-empty";
      rows.appendChild(emptyRow);
    }
  }
  function csvField(value) {
    var text = String(value == null ? "" : value);
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  function exportAdminReport() {
    if (!isAdmin(who())) return msg("adminReportStatus", "Only the administrator can export team reports.");
    var startValue = $("adminReportStart").value, endValue = $("adminReportEnd").value;
    if (!isValidDateValue(startValue) || !isValidDateValue(endValue)) {
      return msg("adminReportStatus", "Choose valid start and end dates for the report.");
    }
    if (startValue > endValue) return msg("adminReportStatus", "The report start date must be on or before its end date.");
    var start = new Date(startValue + "T00:00:00").getTime();
    var end = new Date(endValue + "T00:00:00").getTime() + 86400000;
    var rows = [[
      "Username", "Runner", "Access", "Race goal", "Race date", "Training plan",
      "Sessions complete", "Total sessions", "Plan completion percent",
      "Workouts completed in range", "Last workout"
    ]];
    users.filter(function (account) { return !isAdmin(account); }).forEach(function (account) {
      var member = memberFor(account.u), record = progressFor(account.u), plan = record && record.plan;
      var weeks = plan && Array.isArray(plan.weeks) ? plan.weeks : [];
      var total = 0, completed = 0, inRange = 0, lastWorkout = 0;
      weeks.forEach(function (week) {
        (Array.isArray(week.workouts) ? week.workouts : []).forEach(function (workout) {
          total++;
          if (!workout.done) return;
          completed++;
          var completedAt = Number(workout.completedAt);
          if (!Number.isFinite(completedAt) || completedAt <= 0 || completedAt > Date.now()) return;
          if (completedAt >= start && completedAt < end) inRange++;
          if (completedAt > lastWorkout) lastWorkout = completedAt;
        });
      });
      var goal = member && isValidRaceGoal(member.goalRace) ? member.goalRace : null;
      rows.push([
        account.u, member && member.name || account.display || account.u,
        accountAccessLabel(account), goal ? goal.name : "", goal ? goal.date : "",
        plan && total ? plan.title || "Saved training plan" : "",
        completed, total, total ? Math.round(completed / total * 100) : "",
        inRange, lastWorkout ? new Date(lastWorkout).toISOString() : ""
      ]);
    });
    var csv = rows.map(function (row) { return row.map(csvField).join(","); }).join("\r\n");
    var url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
    var link = el("a");
    link.href = url;
    link.download = "constant-running-team-report-" + startValue + "-to-" + endValue + ".csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    var auditSaved = recordAdminAction("Exported team report", startValue + " to " + endValue);
    msg("adminReportStatus", "Team report downloaded." + (auditSaved ? "" : " Audit history could not be saved."));
  }
  function makeAdminBackup() {
    return {
      format: "constant-running-cloud-backup",
      version: 2,
      exportedAt: new Date().toISOString(),
      data: {
        users: users,
        members: members,
        progress: progressRecords,
        raceEvents: raceEvents,
        coachNotes: coachNotes,
        audit: adminAudit,
        savedPaceResults: load("cr_saved_race_results", []),
        singletDesigns: singletDesigns,
        singletTitles: singletNameOverrides,
        singletMetadata: singletMetadata
      }
    };
  }
  function validAdminBackup(backup, currentAdmin) {
    if (!backup || backup.format !== "constant-running-cloud-backup" || backup.version !== 2 || !backup.data) return false;
    var data = backup.data;
    var backupSingletDesigns = data.singletDesigns === undefined ? [] : data.singletDesigns;
    var backupSingletTitles = data.singletTitles === undefined ? {} : data.singletTitles;
    var backupSingletMetadata = data.singletMetadata === undefined ? {} : data.singletMetadata;
    if (!Array.isArray(data.users) || !Array.isArray(data.members) || !Array.isArray(data.progress) ||
        !Array.isArray(data.raceEvents) || !Array.isArray(data.audit) || !Array.isArray(data.savedPaceResults) ||
        !Array.isArray(backupSingletDesigns) || backupSingletDesigns.length > MAX_SINGLET_DESIGNS ||
        !backupSingletDesigns.every(isValidSingletDesign) ||
        singletImageDataLength(backupSingletDesigns) > MAX_SINGLET_TOTAL_DATA_LENGTH ||
        !isValidSingletNameOverrides(backupSingletTitles) ||
        !isValidSingletMetadata(backupSingletMetadata) ||
        data.audit.length > 100 || data.savedPaceResults.length > 10 ||
        !data.coachNotes || typeof data.coachNotes !== "object" || Array.isArray(data.coachNotes)) return false;
    var usernames = Object.create(null);
    for (var i = 0; i < data.users.length; i++) {
      var account = data.users[i];
      if (!account || !isCloudId(account.u) || usernames[account.u] ||
          ["admin", "member", "coach"].indexOf(account.role) < 0 ||
          account.disabled !== undefined && typeof account.disabled !== "boolean") return false;
      usernames[account.u] = true;
    }
    if (!data.users.some(function (account) { return account.role === "admin" && account.u === currentAdmin.u; })) return false;
    for (var m = 0; m < data.members.length; m++) {
      var member = data.members[m];
      if (!member || typeof member.id !== "string" || typeof member.owner !== "string" ||
          !usernames[member.owner] || typeof member.name !== "string") return false;
    }
    for (var p = 0; p < data.progress.length; p++) {
      var record = data.progress[p];
      if (!record || typeof record.owner !== "string" || !usernames[record.owner] ||
          !record.plan || !Array.isArray(record.plan.weeks)) return false;
      if (record.plan.raceDate !== undefined && record.plan.raceDate !== null && !isValidDateValue(record.plan.raceDate)) return false;
      if (record.plan.planStartDate !== undefined && record.plan.planStartDate !== null && !isValidDateValue(record.plan.planStartDate)) return false;
      for (var w = 0; w < record.plan.weeks.length; w++) {
        var savedWeek = record.plan.weeks[w];
        if (!savedWeek || !Array.isArray(savedWeek.workouts)) return false;
        if (savedWeek.startDate !== undefined && savedWeek.startDate !== null && !isValidDateValue(savedWeek.startDate)) return false;
        if (savedWeek.endDate !== undefined && savedWeek.endDate !== null && !isValidDateValue(savedWeek.endDate)) return false;
        for (var x = 0; x < record.plan.weeks[w].workouts.length; x++) {
          var workout = record.plan.weeks[w].workouts[x];
          if (!workout || typeof workout !== "object" || typeof workout.done !== "boolean" ||
              workout.date !== undefined && workout.date !== null && !isValidDateValue(workout.date) ||
              workout.raceDay !== undefined && typeof workout.raceDay !== "boolean") return false;
        }
      }
    }
    for (var r = 0; r < data.raceEvents.length; r++) {
      var race = data.raceEvents[r];
      if (!race || typeof race.id !== "string" || typeof race.owner !== "string" || !usernames[race.owner] ||
          typeof race.name !== "string" || !isValidDateValue(race.eventDate) ||
          !Number.isFinite(Number(race.distanceKm)) || Number(race.distanceKm) <= 0 ||
          !Number.isFinite(Number(race.timeSeconds)) || Number(race.timeSeconds) <= 0) return false;
    }
    for (var a = 0; a < data.audit.length; a++) {
      var entry = data.audit[a];
      if (!entry || !isCloudId(entry.id) || !Number.isFinite(Number(entry.at)) || typeof entry.actor !== "string" ||
          typeof entry.action !== "string" || typeof entry.details !== "string") return false;
    }
    var noteOwners = Object.keys(data.coachNotes);
    for (var n = 0; n < noteOwners.length; n++) {
      var note = data.coachNotes[noteOwners[n]];
      if (!usernames[noteOwners[n]] || !note || typeof note.text !== "string" || note.text.length > 500 ||
          !Number.isFinite(Number(note.updatedAt)) || typeof note.actor !== "string") return false;
    }
    for (var s = 0; s < data.savedPaceResults.length; s++) {
      var result = data.savedPaceResults[s];
      if (!result || typeof result.id !== "string" || !Number.isFinite(Number(result.km)) ||
          Number(result.km) <= 0 || !Number.isFinite(Number(result.totalSeconds)) ||
          Number(result.totalSeconds) <= 0 || !Number.isFinite(Number(result.savedAt))) return false;
    }
    return true;
  }
  function restoreAdminBackup(data) {
    var keys = [
      ["cr_members", data.members],
      ["cr_progress", data.progress],
      ["cr_events", data.raceEvents],
      ["cr_coach_notes", data.coachNotes],
      ["cr_saved_race_results", data.savedPaceResults],
      ["cr_singlet_designs", data.singletDesigns || []],
      ["cr_singlet_titles", data.singletTitles || {}],
      ["cr_singlet_meta", data.singletMetadata || {}]
    ];
    var previous = [];
    try {
      keys.forEach(function (item) { previous.push(localStorage.getItem(item[0])); });
    } catch (error) {
      return { ok: false, rollbackFailed: false };
    }
    try {
      keys.forEach(function (item) { localStorage.setItem(item[0], JSON.stringify(item[1])); });
      return { ok: true };
    } catch (error) {
      var rollbackFailed = false;
      keys.forEach(function (item, index) {
        try {
          if (previous[index] === null) localStorage.removeItem(item[0]);
          else localStorage.setItem(item[0], previous[index]);
        } catch (rollbackError) {
          rollbackFailed = true;
        }
      });
      return { ok: false, rollbackFailed: rollbackFailed };
    }
  }
  function exportAdminBackup() {
    if (!isAdmin(who())) return msg("adminBackupStatus", "Only the administrator can export a backup.");
    var url = URL.createObjectURL(new Blob([JSON.stringify(makeAdminBackup(), null, 2)], { type: "application/json" }));
    var link = el("a");
    link.href = url;
    link.download = "constant-running-backup-" + localDateValue(new Date()) + ".json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    var auditSaved = recordAdminAction("Downloaded cloud backup", "");
    msg("adminBackupStatus", "Backup downloaded. It contains team profile and training data; keep it private." +
      (auditSaved ? "" : " Audit history could not be saved."));
  }
  function importAdminBackup(file) {
    if (!isAdmin(who())) return msg("adminBackupStatus", "Only the administrator can restore a backup.");
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) return msg("adminBackupStatus", "Backup file is too large (maximum 25 MB).");
    var reader = new FileReader();
    reader.onerror = function () { msg("adminBackupStatus", "Could not read the selected backup file."); };
    reader.onload = function () {
      var backup;
      try {
        backup = JSON.parse(String(reader.result || ""));
      } catch (error) {
        return msg("adminBackupStatus", "The selected file is not valid JSON.");
      }
      var currentAdmin = who();
      if (!validAdminBackup(backup, currentAdmin)) {
        return msg("adminBackupStatus", "This backup is invalid, incomplete, or does not contain your current admin account. No data was changed.");
      }
      if (!window.confirm("Restore this backup? It replaces team data in Supabase for the listed existing accounts. It does not create, delete, or change Auth accounts.")) {
        return msg("adminBackupStatus", "Restore cancelled. No data was changed.");
      }
      var data = backup.data;
      var previous = {
        members: members, progress: progressRecords, events: raceEvents,
        notes: coachNotes, audit: adminAudit, designs: singletDesigns,
        titles: singletNameOverrides, metadata: singletMetadata
      };
      var result = restoreAdminBackup(data);
      if (!result.ok) {
        return msg("adminBackupStatus", result.rollbackFailed
          ? "Restore failed and not all previous browser values could be recovered. Reload and verify the saved data before continuing."
          : "Could not restore the backup. Existing data was preserved.");
      }
      members = data.members;
      progressRecords = data.progress;
      raceEvents = data.raceEvents;
      coachNotes = data.coachNotes;
      adminAudit = previous.audit;
      singletDesigns = data.singletDesigns || [];
      singletNameOverrides = data.singletTitles || {};
      singletMetadata = data.singletMetadata || {};
      recordAdminAction("Restored cloud backup", file.name);
      var syncs = [
        queueCloudWrite("cr_members", members, previous.members),
        queueCloudWrite("cr_progress", progressRecords, previous.progress),
        queueCloudWrite("cr_events", raceEvents, previous.events),
        queueCloudWrite("cr_coach_notes", coachNotes, previous.notes),
        queueCloudWrite("cr_singlet_designs", singletDesigns, previous.designs),
        queueCloudWrite("cr_singlet_titles", singletNameOverrides, previous.titles),
        queueCloudWrite("cr_singlet_meta", singletMetadata, previous.metadata)
      ];
      render();
      Promise.all(syncs).then(function (results) {
        var allSynced = results.every(function (synced) { return synced === true; });
        msg("adminBackupStatus", allSynced
          ? "Backup restored and synced to Supabase."
          : "Backup restored in this browser. One or more Supabase syncs failed; the cloud status shows details.");
      });
    };
    reader.readAsText(file);
  }
  function setAdminPanel(name) {
    var panels = {
      overview: "adminPanelOverview",
      accounts: "adminPanelAccounts",
      profiles: "adminPanelProfiles",
      audit: "adminPanelAudit",
      settings: "adminPanelSettings"
    };
    var titles = {
      overview: "Dashboard",
      accounts: "Accounts",
      profiles: "Team profiles",
      audit: "Audit log",
      settings: "Data & Settings"
    };
    Object.keys(panels).forEach(function (key) { $(panels[key]).hidden = key !== name; });
    Array.prototype.forEach.call(document.querySelectorAll("[data-admin-panel]"), function (button) {
      var selected = button.getAttribute("data-admin-panel") === name;
      button.className = selected ? "on" : "";
      if (selected) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    $("adminWelcome").textContent = titles[name] || titles.overview;
    if (name === "audit") renderAdminAudit();
  }
  Array.prototype.forEach.call(document.querySelectorAll("[data-admin-panel]"), function (button) {
    button.addEventListener("click", function () { setAdminPanel(button.getAttribute("data-admin-panel")); });
  });
  $("adminTeamSearch").addEventListener("input", renderAdminTeamProgress);
  $("adminTeamSort").addEventListener("change", renderAdminTeamProgress);
  ["adminAccountSearch", "adminAccountRoleFilter", "adminAccountSort"].forEach(function (id) {
    $(id).addEventListener("input", render);
    $(id).addEventListener("change", render);
  });
  $("adminExportReport").addEventListener("click", exportAdminReport);
  var reportToday = new Date();
  $("adminReportStart").value = localDateValue(new Date(reportToday.getFullYear(), reportToday.getMonth(), 1));
  $("adminReportEnd").value = localDateValue(reportToday);
  $("adminExportBackup").addEventListener("click", exportAdminBackup);
  $("adminImportBackup").addEventListener("change", function () {
    var file = this.files && this.files[0];
    importAdminBackup(file);
    this.value = "";
  });
  $("closeAdminRunner").addEventListener("click", function () { $("adminRunnerDialog").close(); });
  $("adminRunnerDialog").addEventListener("click", function (event) {
    if (event.target === $("adminRunnerDialog")) $("adminRunnerDialog").close();
  });
  $("adminCoachNoteForm").addEventListener("submit", function (event) {
    event.preventDefault();
    if (!isAdmin(who())) return msg("adminCoachNoteStatus", "Only the administrator can save a suggestion.");
    var owner = this.dataset.owner, target = users.filter(function (account) { return account.u === owner; })[0];
    if (!target || isAdmin(target)) return msg("adminCoachNoteStatus", "This member account is no longer available.");
    var text = $("adminCoachNote").value.trim();
    if (text.length > 500) return msg("adminCoachNoteStatus", "Keep the suggestion to 500 characters or fewer.");
    var nextNotes = copyCoachNotes();
    if (text) nextNotes[owner] = { text: text, updatedAt: Date.now(), actor: who().display || who().u };
    else delete nextNotes[owner];
    if (!save("cr_coach_notes", nextNotes)) return msg("adminCoachNoteStatus", "Could not save this suggestion on this device. No changes were made.");
    coachNotes = nextNotes;
    var auditSaved = recordAdminAction(text ? "Saved runner suggestion" : "Cleared runner suggestion", owner);
    msg("adminCoachNoteStatus", (text ? "Suggestion saved." : "Suggestion cleared.") +
      (auditSaved ? "" : " Audit history could not be saved."));
  });
  /* tabs */
  function open(immediate) {
    var update = function () {
      ["viewCalc", "viewPlan", "viewSinglet", "viewProfile"].forEach(function (i) { $(i).hidden = true; });
      $("viewTeam").hidden = false;
      document.body.classList.add("team-view");
      document.body.classList.remove("profile-view");
      document.body.classList.toggle("admin-mode", isAdmin(who()));
      ["tabCalc", "tabPlan", "tabTeam", "tabSinglet", "tabProfile"].forEach(function (id) {
        var selected = id === "tabTeam";
        $(id).setAttribute("aria-selected", String(selected));
        $(id).tabIndex = selected ? 0 : -1;
      });
      window.scrollTo(0, 0);
    };
    var navigate = function () {
      if ($("viewTeam").hidden && !immediate) transitionPanels(update);
      else {
        cancelPanelTransition();
        update();
      }
    };
    window.dispatchEvent(new CustomEvent("cr:request-plan-navigation", { detail: { continue: navigate } }));
  }
  $("tabTeam").addEventListener("click", function () { open(false); });
  document.querySelector(".tabs").addEventListener("keydown", function (event) {
    if (["ArrowRight", "ArrowLeft", "Home", "End"].indexOf(event.key) < 0) return;
    var tabs = Array.prototype.filter.call(this.querySelectorAll('[role="tab"]'), function (tab) {
      return !tab.hidden && !tab.disabled;
    });
    var currentIndex = tabs.indexOf(document.activeElement);
    if (currentIndex < 0 || !tabs.length) return;
    var nextIndex = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 :
      (currentIndex + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    event.preventDefault();
    tabs[nextIndex].focus();
    tabs[nextIndex].click();
  });

  function reviewCoachRequest(account, approved) {
    if (!isAdmin(who())) return msg("adminDashboardErr", "Only the administrator can review coach requests.");
    if (!account || account.requestedRole !== "coach" ||
        (account.approvalStatus !== "pending" && account.approvalStatus !== "rejected")) {
      return msg("adminDashboardErr", "This coach request is no longer available.");
    }
    if (!approved && !window.confirm("Reject the coach request from " + (account.display || account.u) + "? Their account will remain a member.")) return;
    var previousRole = account.role, previousStatus = account.approvalStatus;
    account.role = approved ? "coach" : "member";
    account.approvalStatus = approved ? "approved" : "rejected";
    if (!save("cr_users", users)) {
      account.role = previousRole;
      account.approvalStatus = previousStatus;
      return msg("adminDashboardErr", "Could not save this account decision on this device.");
    }
    render();
    var auditSaved = recordAdminAction(approved ? "Approved coach request" : "Rejected coach request", account.u);
    $("adminAccountStatus").textContent = approved
      ? (account.display || account.u) + " is now approved as a coach."
      : (account.display || account.u) + "'s coach request was rejected; their member account remains active.";
    if (!auditSaved) $("adminAccountStatus").textContent += " Audit history could not be saved.";
    $("adminAccountStatus").hidden = false;
  }

  function showTeammateDetails(member) {
    if (!member || !members.some(function (item) { return item.owner === member.owner; })) return;
    $("teammateDialogTitle").textContent = member.name || "Teammate";
    var content = $("teammateDetailContent");
    content.innerHTML = "";

    var profile = el("section", "teammate-detail-section teammate-profile-details");
    var avatar = el("div", "teammate-detail-avatar");
    if (member.photo) {
      var photoImage = el("img");
      photoImage.src = member.photo;
      photoImage.alt = "";
      avatar.appendChild(photoImage);
    } else avatar.textContent = initials(member.name);
    var profileCopy = el("div", "teammate-detail-copy");
    profileCopy.appendChild(el("h3", "", member.name || "Teammate"));
    var fields = [["Role", member.role], ["Location", member.location], ["Running goal", member.goal], ["About", member.bio]];
    if (isValidRaceGoal(member.goalRace)) {
      var raceGoal = member.goalRace;
      var raceGoalText = raceGoal.name + " · " + new Date(raceGoal.date + "T00:00:00").toLocaleDateString() +
        " · " + Number(raceGoal.distanceKm).toFixed(1) + " km";
      if (Number(raceGoal.goalSeconds) > 0) raceGoalText += " · Goal " + raceTimeLabel(Number(raceGoal.goalSeconds));
      fields.push(["Next race", raceGoalText]);
    }
    fields.forEach(function (field) {
      if (field[1]) {
        var line = el("p", "teammate-detail-line");
        line.appendChild(el("strong", "", field[0] + ": "));
        line.appendChild(document.createTextNode(field[1]));
        profileCopy.appendChild(line);
      }
    });
    if (!profileCopy.querySelector(".teammate-detail-line")) {
      profileCopy.appendChild(el("p", "note", "This teammate has not added profile details yet."));
    }
    profile.appendChild(avatar);
    profile.appendChild(profileCopy);
    content.appendChild(profile);

    var eventSection = el("section", "teammate-detail-section");
    eventSection.appendChild(el("h3", "", "Race events"));
    var events = raceEvents.filter(function (record) { return record.owner === member.owner; });
    events.sort(function (a, b) { return String(b.eventDate || "").localeCompare(String(a.eventDate || "")); });
    if (!events.length) eventSection.appendChild(el("p", "note", "No race events have been shared yet."));
    events.forEach(function (record) {
      var row = el("article", "teammate-event");
      var eventHeading = el("div", "teammate-event-heading");
      eventHeading.appendChild(el("strong", "", record.name || "Race event"));
      var eventDate = new Date(String(record.eventDate || "") + "T00:00:00");
      eventHeading.appendChild(el("time", "note", isNaN(eventDate.getTime()) ? "Date not recorded" : eventDate.toLocaleDateString()));
      var distance = Number(record.distanceKm), seconds = Number(record.timeSeconds);
      var eventSummary = Number.isFinite(distance) && distance > 0 && Number.isFinite(seconds) && seconds > 0
        ? distance + " km · " + raceTimeLabel(seconds) + " · " + raceTimeLabel(Math.round(seconds / distance)) + " / km"
        : "Result details unavailable";
      row.appendChild(eventHeading);
      row.appendChild(el("p", "note", eventSummary));
      eventSection.appendChild(row);
    });
    content.appendChild(eventSection);

    var training = el("section", "teammate-detail-section");
    training.appendChild(el("h3", "", "Training progress"));
    var record = progressFor(member.owner), plan = record && record.plan;
    var weeks = plan && Array.isArray(plan.weeks) ? plan.weeks : [];
    if (!weeks.length) {
      training.appendChild(el("p", "note", "No training plan has been shared yet."));
    } else {
      var total = 0, completed = 0;
      weeks.forEach(function (week) {
        (Array.isArray(week.workouts) ? week.workouts : []).forEach(function (workout) {
          total++;
          if (workout.done) completed++;
        });
      });
      training.appendChild(el("p", "note", (plan.title || "Training plan") + " · " + completed + " of " + total + " sessions complete"));
      weeks.forEach(function (week, weekIndex) {
        var workouts = Array.isArray(week.workouts) ? week.workouts : [];
        if (!workouts.length) return;
        var weekDetails = el("details", "teammate-plan-week");
        weekDetails.appendChild(el("summary", "", "Week " + (week.number || weekIndex + 1)));
        workouts.forEach(function (workout) {
          var workoutRow = el("p", "teammate-workout");
          var label = (workout.done ? "✓ " : "○ ") + (workout.day || "Workout") + " · " + (workout.name || "Training session");
          if (Number.isFinite(Number(workout.distanceKm))) label += " · " + Number(workout.distanceKm).toFixed(1) + " km";
          workoutRow.textContent = label;
          weekDetails.appendChild(workoutRow);
        });
        training.appendChild(weekDetails);
      });
    }
    content.appendChild(training);
    $("teammateDialog").showModal();
  }

  $("closeTeammateDialog").addEventListener("click", function () { $("teammateDialog").close(); });
  $("teammateDialog").addEventListener("click", function (event) {
    if (event.target === $("teammateDialog")) $("teammateDialog").close();
  });

  /* render */
  function render() {
    var u = who(), admin = isAdmin(u);
    if (u && $("guestSignInDialog").open) $("guestSignInDialog").close();
    var listedMembers = members.filter(function (member) {
      var owner = users.filter(function (account) { return account.u === member.owner; })[0];
      return (admin || !isDisabled(owner)) && (!u || admin || member.owner !== u.u);
    });
    var g = $("tmGrid"); g.innerHTML = "";
    listedMembers.forEach(function (m) {
      var c = el("div", "tm");
      c.dataset.owner = m.owner;
      if (m.photo) { var im = el("img", "av"); im.src = m.photo; im.alt = m.name; c.appendChild(im); }
      else c.appendChild(el("div", "av", m.name.trim().slice(0, 1).toUpperCase()));
      c.appendChild(el("h3", "", m.name));
      var activeStatus = el("span", "tm-active-status", "Active now");
      activeStatus.hidden = true;
      c.appendChild(activeStatus);
      if (m.role) c.appendChild(el("p", "rl", m.role));
      var viewDetails = el("button", "tm-view", "View profile");
      viewDetails.type = "button";
      viewDetails.setAttribute("aria-label", "View " + m.name + "'s profile, race events, and training progress");
      viewDetails.addEventListener("click", function () { showTeammateDetails(m); });
      c.appendChild(viewDetails);
      if (can(m)) {
        var a = el("div", "act"), e = el("button", "", "Edit"), d = el("button", "", "Delete");
        e.type = d.type = "button";
        e.addEventListener("click", function () { startEdit(m); });
        d.addEventListener("click", function () {
          if (!confirm("Delete " + m.name + "?")) return;
          var adminAction = isAdmin(who());
          var nextMembers = members.filter(function (x) { return x.id !== m.id; });
          if (!save("cr_members", nextMembers)) return msg("mErr", "Could not delete this profile from this device. No changes were made.");
          members = nextMembers;
          if (editId === m.id) stopEdit();
          render();
          if (adminAction && !recordAdminAction("Deleted team profile", m.name)) {
            msg("adminDashboardErr", "Profile deleted, but audit history could not be saved.");
          }
        });
        a.appendChild(e); a.appendChild(d); c.appendChild(a);
      }
      g.appendChild(c);
    });
    updatePresence();
    $("teamDirectoryTitle").textContent = u && !admin ? "Your teammates" : "Meet the team";
    $("tmEmpty").hidden = listedMembers.length > 0;
    $("teamDirectory").hidden = !((!!u && !admin) || (guestView && members.length > 0));
    $("teamNoProfiles").hidden = !(guestView && !u && members.length === 0);
    $("tabProfile").hidden = !u || admin;
    if ((!u || admin) && !$("viewProfile").hidden) open(true);
    $("authIn").hidden = !u || admin;
    $("authOut").hidden = !!u;
    var hasOwnProfile = !!u && !admin && members.some(function (member) { return member.owner === u.u; });
    var showProfileEditor = !!u && !admin && (!hasOwnProfile || !!editId);
    if (showProfileEditor && !$("profileAccess").open) $("profileAccess").showModal();
    else if (!showProfileEditor && $("profileAccess").open) $("profileAccess").close();
    $("mForm").hidden = hasOwnProfile && !editId;
    $("mTitle").hidden = hasOwnProfile && !editId;
    $("memberProfileNote").hidden = !hasOwnProfile || !!editId;
    $("authCard").hidden = !!u || admin || guestView;
    $("headerSignIn").hidden = !!u || admin;
    $("viewAsGuest").hidden = !!u || guestView;
    $("guestNote").hidden = true;
    $("adminAccess").hidden = !admin;
    $("adminSetup").hidden = true;
    $("adminDashboard").hidden = !admin;
    document.body.classList.toggle("admin-mode", admin);
    renderMemberDashboard(u);
    renderTeamFeed(u);
    renderSingletGallery();
    window.dispatchEvent(new CustomEvent("cr:member-state", { detail: { isMember: !!u && !admin } }));
    if (admin && $("viewTeam").hidden) open();
    $("adminProfileName").textContent = admin ? (u.display || u.u) : "Administrator";
    $("adminAvatar").textContent = admin ? initials(u.display || u.u) : "CR";
    $("adminAccountCount").textContent = String(users.length);
    $("adminMemberCount").textContent = String(users.filter(function (account) { return !isAdmin(account) && !isDisabled(account) && account.role === "member"; }).length);
    $("adminProfileCount").textContent = String(members.length);
    var now = new Date(), monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    $("adminNewCount").textContent = String(users.filter(function (account) { return account.createdAt >= monthStart; }).length);
    $("signOut").hidden = !u || admin;
    $("adminAccountRows").innerHTML = "";
    $("adminProfileRows").innerHTML = "";
    $("adminRecentAccounts").innerHTML = "";
    $("adminLatestUpdates").innerHTML = "";
    $("adminAccountStatus").hidden = true;
    var pendingCoachRequests = users.filter(hasPendingCoachRequest).length;
    $("adminCoachRequestsNote").textContent = pendingCoachRequests
      ? pendingCoachRequests + " coach request" + (pendingCoachRequests === 1 ? "" : "s") + " waiting for your review."
      : "No coach requests are waiting for review.";
    $("adminCoachRequestsNote").hidden = !admin;
    msg("adminDashboardErr", "");
    msg("adminClearErr", "");
    $("adminClearPinStatus").textContent = load("cr_clear_pin", null)
      ? "A clear PIN is saved on this browser. You can replace it above."
      : "Set a PIN before using Clear all data.";
    if (u) {
      $("whoami").textContent = "Signed in as " + (u.display || u.u) + " (" + (admin ? "Admin" : u.role === "coach" ? "Coach" : "Member") + ")";
    }
    if (!admin) return;
    renderAdminTeamProgress();
    renderAdminAudit();
    users.slice().sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); }).slice(0, 5).forEach(function (account) {
      var item = el("div", "admin-list-row"), avatar = el("span", "admin-list-avatar", initials(account.display || account.u));
      var copy = el("span", "admin-list-copy"), title = el("strong", "", account.display || account.u);
      var detail = el("small", "", dateLabel(account.createdAt));
      var badgeLabel = isDisabled(account) ? accountAccessLabel(account) :
        isAdmin(account) ? "Admin" : hasPendingCoachRequest(account) ? "Coach pending" : account.role === "coach" ? "Coach" : "Member";
      var badgeStatus = isDisabled(account) ? "admin-status-inactive" :
        isAdmin(account) ? "admin-status-admin" :
        hasPendingCoachRequest(account) ? "admin-status-pending" :
        account.role === "coach" ? "admin-status-coach" : "admin-status-member";
      var badge = el("span", "admin-status-badge " + badgeStatus, badgeLabel);
      copy.appendChild(title); copy.appendChild(detail);
      item.appendChild(avatar); item.appendChild(copy); item.appendChild(badge);
      $("adminRecentAccounts").appendChild(item);
    });
    if (!users.length) $("adminRecentAccounts").appendChild(el("p", "admin-empty", "No accounts to show."));
    members.slice().sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); }).slice(0, 4).forEach(function (member) {
      var owner = users.filter(function (account) { return account.u === member.owner; })[0];
      var item = el("div", "admin-update-row"), dot = el("span", "admin-update-dot");
      var copy = el("span", "admin-list-copy"), title = el("strong", "", member.name + " joined the team");
      var detail = el("small", "", "Added by " + (owner ? owner.display || owner.u : "Unknown"));
      var date = el("small", "admin-update-date", dateLabel(member.createdAt));
      copy.appendChild(title); copy.appendChild(detail);
      item.appendChild(dot); item.appendChild(copy); item.appendChild(date);
      $("adminLatestUpdates").appendChild(item);
    });
    if (!members.length) $("adminLatestUpdates").appendChild(el("p", "admin-empty", "No team profile activity yet."));
    var accountQuery = $("adminAccountSearch").value.trim().toLowerCase();
    var accountRole = $("adminAccountRoleFilter").value;
    var accountSort = $("adminAccountSort").value;
    var filteredAccounts = users.filter(function (account) {
      var accessMatches = accountRole === "all" ||
        accountRole === "admin" && isAdmin(account) ||
        accountRole === "member" && !isDisabled(account) && account.role === "member" && !hasPendingCoachRequest(account) ||
        accountRole === "coach" && !isDisabled(account) && account.role === "coach" ||
        accountRole === "pending" && !isDisabled(account) && hasPendingCoachRequest(account) ||
        accountRole === "inactive" && isDisabled(account);
      var name = String(account.display || account.u || "").toLowerCase();
      return accessMatches && (!accountQuery || name.indexOf(accountQuery) >= 0 || account.u.toLowerCase().indexOf(accountQuery) >= 0);
    });
    filteredAccounts.sort(function (a, b) {
      if (accountSort === "name") return String(a.display || a.u).localeCompare(String(b.display || b.u));
      var dateDifference = (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
      return accountSort === "oldest" ? -dateDifference : dateDifference;
    });
    $("adminAccountFilterSummary").textContent = "Showing " + filteredAccounts.length + " of " + users.length + " accounts.";
    filteredAccounts.forEach(function (account) {
      var row = el("tr");
      addCell(row, account.display || account.u, "User");
      var accessCell = addCell(row, "", "Access");
      var accessStatus = isDisabled(account) ? "admin-status-inactive" :
        isAdmin(account) ? "admin-status-admin" :
        hasPendingCoachRequest(account) ? "admin-status-pending" :
        account.role === "coach" ? "admin-status-coach" : "admin-status-member";
      accessCell.appendChild(el("span", "admin-status-badge " + accessStatus, accountAccessLabel(account)));
      addCell(row, dateLabel(account.createdAt), "Created");
      var actions = el("td");
      actions.setAttribute("data-label", "Actions");
      if (account.u !== u.u) {
        var actionGroup = el("div", "admin-account-actions");
        if (hasPendingCoachRequest(account) || (account.requestedRole === "coach" && account.approvalStatus === "rejected")) {
          var approveCoach = el("button", "table-action", "Approve coach");
          approveCoach.type = "button";
          approveCoach.addEventListener("click", function () { reviewCoachRequest(account, true); });
          actionGroup.appendChild(approveCoach);
          if (hasPendingCoachRequest(account)) {
            var rejectCoach = el("button", "table-action", "Reject request");
            rejectCoach.type = "button";
            rejectCoach.addEventListener("click", function () { reviewCoachRequest(account, false); });
            actionGroup.appendChild(rejectCoach);
          }
        }
        if (!isAdmin(account)) {
          var toggleActive = el("button", "table-action", isDisabled(account) ? "Reactivate" : "Deactivate");
          toggleActive.type = "button";
          toggleActive.addEventListener("click", function () {
            var disabling = !isDisabled(account);
            if (disabling && !window.confirm("Deactivate " + (account.display || account.u) + "? Their existing data will be kept, but they will not be able to sign in.")) return;
            var updatedAccount = Object.assign({}, account, { disabled: disabling });
            var nextAccounts = users.map(function (item) { return item.u === account.u ? updatedAccount : item; });
            if (!save("cr_users", nextAccounts)) return msg("adminDashboardErr", "Could not update this account on this device. No changes were made.");
            users = nextAccounts;
            var auditSaved = recordAdminAction(disabling ? "Deactivated member account" : "Reactivated member account", account.u);
            render();
            $("adminAccountStatus").textContent = (disabling ? "Account deactivated. Its saved data was kept." : "Account reactivated.") +
              (auditSaved ? "" : " Audit history could not be saved.");
            $("adminAccountStatus").hidden = false;
          });
          actionGroup.appendChild(toggleActive);
        }
        var remove = el("button", "table-action", "Delete in Supabase");
        remove.type = "button";
        remove.addEventListener("click", function () {
          $("adminAccountStatus").textContent = "Permanently delete this account in Supabase → Authentication → Users. Search for user ID " +
            account.u + "; its linked database rows are removed automatically.";
          $("adminAccountStatus").hidden = false;
        });
        actionGroup.appendChild(remove);
        actions.appendChild(actionGroup);
      } else actions.textContent = "Current account";
      row.appendChild(actions);
      $("adminAccountRows").appendChild(row);
    });
    if (!filteredAccounts.length) {
      var accountEmptyRow = el("tr"), accountEmptyCell = addCell(accountEmptyRow, "No accounts match these filters.");
      accountEmptyCell.colSpan = 4;
      accountEmptyCell.className = "admin-empty";
      $("adminAccountRows").appendChild(accountEmptyRow);
    }
    members.forEach(function (member) {
      var owner = users.filter(function (account) { return account.u === member.owner; })[0];
      var row = el("tr");
      addCell(row, member.name, "Name");
      addCell(row, member.role || "—", "Role");
      addCell(row, owner ? owner.display || owner.u : "Unknown", "Created by");
      addCell(row, dateLabel(member.createdAt), "Created");
      $("adminProfileRows").appendChild(row);
    });
    if (!members.length) {
      var emptyRow = el("tr"), emptyCell = addCell(emptyRow, "No team profiles yet.");
      emptyCell.colSpan = 4;
      $("adminProfileRows").appendChild(emptyRow);
    }
  }

  /* sign in / create account */
  function validUsername(value) { return /^[a-z0-9_][a-z0-9_. -]{2,39}$/.test(value); }
  function setMode(m) {
    mode = m; var up = m === "up";
    $("modeIn").className = up ? "" : "on"; $("modeUp").className = up ? "on" : "";
    $("authTitle").textContent = up ? "Create account" : "Sign in";
    $("aBtn").textContent = up ? "Create account" : "Sign in";
    $("aPass2f").hidden = !up; msg("aErr", "");
    $("aFirstNameField").hidden = !up;
    $("aLastNameField").hidden = !up;
    $("aUsernameField").hidden = !up;
    $("aRoleField").hidden = !up;
    $("forgotPassword").hidden = up;
    if (up) $("aStatus").hidden = true;
    $("aPass").autocomplete = up ? "new-password" : "current-password";
  }
  $("modeIn").addEventListener("click", function () { setMode("in"); });
  $("modeUp").addEventListener("click", function () { setMode("up"); });
  $("aEmail").addEventListener("input", function () { $("aStatus").hidden = true; });
  $("forgotPassword").addEventListener("click", function () {
    msg("aErr", "");
    if (!supabaseClient) return msg("aErr", "Supabase could not load. Check your internet connection and reload.");
    var email = $("aEmail").value.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return msg("aErr", "Enter your account email address first.");
    }
    var redirectTo = window.location.href.split(/[?#]/)[0];
    supabaseClient.auth.resetPasswordForEmail(email, { redirectTo: redirectTo }).then(function (result) {
      if (result.error) {
        msg("aErr", "Could not send a reset email. Check Supabase Auth URL settings and try again.");
        console.error("Supabase password recovery request failed:", result.error);
        return;
      }
      $("aStatus").textContent = "If an account exists for this email, Supabase will send a password reset link.";
      $("aStatus").hidden = false;
    }).catch(function (error) {
      msg("aErr", "Could not send a reset email. Check your connection and try again.");
      console.error("Supabase password recovery request failed:", error);
    });
  });
  $("cancelPasswordRecovery").addEventListener("click", function () {
    $("passwordRecoveryDialog").close();
  });
  $("passwordRecoveryDialog").addEventListener("close", function () {
    $("passwordRecoveryForm").reset();
    msg("passwordRecoveryErr", "");
  });
  $("passwordRecoveryForm").addEventListener("submit", function (event) {
    event.preventDefault();
    msg("passwordRecoveryErr", "");
    var password = $("recoveryPassword").value;
    if (password.length < 6) return msg("passwordRecoveryErr", "Use at least 6 characters for the new password.");
    if (password !== $("recoveryPasswordConfirm").value) {
      return msg("passwordRecoveryErr", "The passwords do not match.");
    }
    supabaseClient.auth.updateUser({ password: password }).then(function (result) {
      if (result.error) {
        msg("passwordRecoveryErr", "Could not update your password. Request a new reset email and try again.");
        console.error("Supabase password update failed:", result.error);
        return;
      }
      $("passwordRecoveryDialog").close();
      $("aStatus").textContent = "Your password was updated.";
      $("aStatus").hidden = false;
    }).catch(function (error) {
      msg("passwordRecoveryErr", "Could not update your password. Check your connection and try again.");
      console.error("Supabase password update failed:", error);
    });
  });
  $("authForm").addEventListener("submit", function (e) {
    e.preventDefault(); msg("aErr", "");
    if (!supabaseClient) return msg("aErr", "Supabase could not load. Check your internet connection and reload.");
    var email = $("aEmail").value.trim().toLowerCase(), pw = $("aPass").value;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return msg("aErr", "Enter a valid email address.");
    if (mode === "up") {
      var firstName = $("aFirstName").value.trim(), lastName = $("aLastName").value.trim();
      var username = $("aUser").value.trim().toLowerCase();
      var requestedRole = $("aRequestedRole").value === "coach" ? "coach" : "member";
      if (!firstName) return msg("aErr", "Enter your first name.");
      if (!lastName) return msg("aErr", "Enter your last name.");
      if (!validUsername(username)) return msg("aErr", "Username must be 3–40 characters and use letters, numbers, spaces, dots, underscores, or hyphens.");
      var display = firstName + " " + lastName;
      if (pw.length < 6) return msg("aErr", "Password must be at least 6 characters.");
      if (pw !== $("aPass2").value) return msg("aErr", "Passwords do not match.");
      supabaseClient.auth.signUp({
        email: email,
        password: pw,
        options: {
          emailRedirectTo: window.location.href.split(/[?#]/)[0],
          data: {
            username: username,
            display_name: display,
            requested_role: requestedRole === "coach" ? "coach" : null
          }
        }
      }).then(function (result) {
        if (result.error) return msg("aErr", "Could not create the account: " + result.error.message);
        ["aFirstName", "aLastName", "aUser", "aEmail", "aPass", "aPass2"].forEach(function (id) { $(id).value = ""; });
        $("aRequestedRole").value = "member";
        if (result.data.session) {
          loadCloudState(result.data.session);
        } else {
          setMode("in");
          $("aStatus").textContent = "Account created. Check your email to confirm it, then sign in.";
          $("aStatus").hidden = false;
        }
      }).catch(function (error) {
        msg("aErr", "Could not create the account. Check your connection and try again.");
        console.error("Supabase sign-up failed:", error);
      });
    } else {
      supabaseClient.auth.signInWithPassword({ email: email, password: pw }).then(function (result) {
        if (result.error) return msg("aErr", "Sign-in failed. Check your email and password, and confirm your email if required.");
        loadCloudState(result.data.session);
      }).catch(function (error) {
        msg("aErr", "Could not sign in. Check your connection and try again.");
        console.error("Supabase sign-in failed:", error);
      });
    }
  });
  function signOut() {
    var finishSignOut = function () {
      if (!supabaseClient) return;
      supabaseClient.auth.signOut().then(function (result) {
        if (result.error) {
          setCloudSyncStatus("Could not sign out. Please try again.", true);
          console.error("Supabase sign-out failed:", result.error);
          return;
        }
        clearCloudState();
        guestView = false;
        removePresence();
        stopEdit();
        setMode("in");
        render();
      }).catch(function (error) {
        setCloudSyncStatus("Could not sign out. Please try again.", true);
        console.error("Supabase sign-out failed:", error);
      });
    };
    window.dispatchEvent(new CustomEvent("cr:request-plan-navigation", { detail: { continue: finishSignOut } }));
  }
  var signOutButton = document.createElement("button");
  signOutButton.type = "button";
  signOutButton.id = "signOut";
  signOutButton.className = "toggle header-sign-out";
  signOutButton.textContent = "Sign out";
  signOutButton.hidden = true;
  document.querySelector("header").appendChild(signOutButton);
  $("signOut").addEventListener("click", signOut);
  $("adminSignOut").addEventListener("click", signOut);
  $("headerSignIn").addEventListener("click", function () {
    $("guestSignInContent").appendChild($("authOut"));
    $("guestSignInDialog").showModal();
    $("aEmail").focus();
  });
  $("closeGuestSignIn").addEventListener("click", function () { $("guestSignInDialog").close(); });
  $("guestSignInDialog").addEventListener("close", function () {
    $("authCard").appendChild($("authOut"));
  });
  $("viewAsGuest").addEventListener("click", function () { guestView = true; render(); });
  window.addEventListener("cr:save-progress", function (event) {
    var detail = event.detail || {}, account = who(), plan = detail.plan;
    var notify = function (message, saved) {
      detail.saved = saved === true;
      window.dispatchEvent(new CustomEvent("cr:progress-saved", { detail: { message: message, saved: detail.saved } }));
    };
    if (!account || isAdmin(account)) return notify("Sign in with a team member account to save progress.");
    if (!plan || !Array.isArray(plan.weeks) || !plan.weeks.length) return notify("This plan could not be saved. Generate it again and retry.");
    var copy;
    try { copy = JSON.parse(JSON.stringify(plan)); } catch (e) { return notify("This plan could not be saved. Generate it again and retry."); }
    var nextRecords = progressRecords.slice(), index = nextRecords.findIndex(function (record) { return record.owner === account.u; });
    var savedRecord = { owner: account.u, plan: copy, savedAt: Date.now() };
    if (index === -1) nextRecords.push(savedRecord);
    else nextRecords[index] = savedRecord;
    if (!save("cr_progress", nextRecords)) return notify("Could not save your plan on this device. Free browser storage and try again.");
    progressRecords = nextRecords;
    renderMemberDashboard(account);
    renderTeamFeed(account);
    notify("Training plan saved. Mark workouts complete as you go.", true);
  });
  $("memberProgressList").addEventListener("change", function (event) {
    var input = event.target;
    if (!input.classList.contains("progress-check")) return;
    var account = who(), record = account && progressFor(account.u);
    var weekIndex = Number(input.dataset.weekIndex), workoutIndex = Number(input.dataset.workoutIndex);
    var week = record && record.plan && record.plan.weeks[weekIndex];
    var workout = week && Array.isArray(week.workouts) ? week.workouts[workoutIndex] : null;
    if (!account || isAdmin(account) || !workout) return;
    var oldDone = !!workout.done, oldCompletedAt = workout.completedAt;
    workout.done = input.checked;
    workout.completedAt = input.checked ? Date.now() : null;
    if (!save("cr_progress", progressRecords)) {
      workout.done = oldDone; workout.completedAt = oldCompletedAt;
      input.checked = oldDone;
      $("memberProgressErr").textContent = "Could not save this progress update on your device. Free browser storage and try again.";
      $("memberProgressErr").hidden = false;
      return;
    }
    $("memberProgressErr").hidden = true;
    renderMemberDashboard(account);
    renderTeamFeed(account);
  });
  function resetRaceEventForm() {
    $("raceEventForm").reset();
    $("raceEventDate").value = localDateValue(new Date());
    $("raceEventDate").max = localDateValue(new Date());
    msg("raceEventErr", "");
  }
  $("goalRaceDate").min = localDateValue(new Date());
  $("goalRaceForm").addEventListener("submit", function (event) {
    event.preventDefault();
    msg("goalRaceErr", "");
    msg("goalRaceStatus", "");
    var account = who(), member = account && !isAdmin(account) ? memberFor(account.u) : null;
    if (!member) return msg("goalRaceErr", "Sign in with a member account to set a race goal.");
    var name = $("goalRaceName").value.trim();
    var date = $("goalRaceDate").value;
    var distanceKm = Number($("goalRaceDistance").value);
    var hours = Number($("goalRaceHours").value || 0);
    var minutes = Number($("goalRaceMinutes").value || 0);
    var seconds = Number($("goalRaceSeconds").value || 0);
    if (!name) return msg("goalRaceErr", "Enter a race name.");
    if (!isValidDateValue(date) || date < localDateValue(new Date())) {
      return msg("goalRaceErr", "Choose today or a future race date.");
    }
    if (!Number.isFinite(distanceKm) || distanceKm < 0.01 || distanceKm > 200) {
      return msg("goalRaceErr", "Enter a distance between 0.01 and 200 km.");
    }
    if (![hours, minutes, seconds].every(function (value) { return Number.isInteger(value) && value >= 0; }) || minutes > 59 || seconds > 59) {
      return msg("goalRaceErr", "Enter a valid goal time. Minutes and seconds must be between 0 and 59.");
    }
    var goalSeconds = hours * 3600 + minutes * 60 + seconds;
    var previousGoal = member.goalRace;
    member.goalRace = {
      name: name,
      date: date,
      distanceKm: distanceKm,
      goalSeconds: goalSeconds || null
    };
    if (!save("cr_members", members)) {
      if (previousGoal === undefined) delete member.goalRace;
      else member.goalRace = previousGoal;
      return msg("goalRaceErr", "Could not save your race goal on this device. Free browser storage and try again.");
    }
    $("goalRaceEditor").open = false;
    renderMemberDashboard(account);
    msg("goalRaceStatus", "Race goal saved.");
  });
  $("removeRaceGoal").addEventListener("click", function () {
    var account = who(), member = account && !isAdmin(account) ? memberFor(account.u) : null;
    if (!member || !member.goalRace) return;
    var previousGoal = member.goalRace;
    delete member.goalRace;
    if (!save("cr_members", members)) {
      member.goalRace = previousGoal;
      return msg("goalRaceStatus", "Could not remove your race goal on this device.");
    }
    renderMemberDashboard(account);
    msg("goalRaceStatus", "Race goal removed.");
  });
  $("overviewPlanAction").addEventListener("click", function () {
    if (this.dataset.action === "progress") {
      document.querySelector(".member-progress-card").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    $("memberMakePlan").click();
  });
  $("memberQuickCalc").addEventListener("click", function () { $("tabCalc").click(); });
  $("memberQuickPlan").addEventListener("click", function () {
    var account = who(), member = account && memberFor(account.u);
    if (!$("pRaceDate").value && member && isValidRaceGoal(member.goalRace) &&
        member.goalRace.date >= localDateValue(new Date())) {
      $("pRaceDate").value = member.goalRace.date;
      $("pRaceDate").dispatchEvent(new Event("change", { bubbles: true }));
    }
    $("tabPlan").click();
  });
  $("raceEventDate").value = localDateValue(new Date());
  $("raceEventDate").max = localDateValue(new Date());
  $("goalRaceDate").value = "";
  $("addRaceEvent").addEventListener("click", function () {
    var account = who();
    if (!account || isAdmin(account)) return;
    resetRaceEventForm();
    msg("raceEventsErr", "");
    msg("raceEventStatus", "");
    $("raceEventDialog").showModal();
    $("raceEventName").focus();
  });
  $("cancelRaceEvent").addEventListener("click", function () {
    $("raceEventDialog").close();
  });
  $("raceEventDialog").addEventListener("close", resetRaceEventForm);
  $("raceEventDialog").addEventListener("click", function (event) {
    if (event.target === $("raceEventDialog")) $("raceEventDialog").close();
  });
  $("raceEventForm").addEventListener("submit", function (event) {
    event.preventDefault();
    msg("raceEventErr", "");
    msg("raceEventsErr", "");
    var account = who();
    if (!account || isAdmin(account)) return msg("raceEventErr", "Sign in with a member account to save an event result.");
    var name = $("raceEventName").value.trim();
    var distanceKm = Number($("raceEventDistance").value);
    var hours = Number($("raceEventHours").value || 0);
    var minutes = Number($("raceEventMinutes").value || 0);
    var seconds = Number($("raceEventSeconds").value || 0);
    var eventDate = $("raceEventDate").value;
    if (!name) return msg("raceEventErr", "Enter the event name.");
    if (!Number.isFinite(distanceKm) || distanceKm <= 0) return msg("raceEventErr", "Enter a distance greater than zero.");
    if (![hours, minutes, seconds].every(function (value) { return Number.isInteger(value) && value >= 0; }) || minutes > 59 || seconds > 59) {
      return msg("raceEventErr", "Enter a valid finish time. Minutes and seconds must be between 0 and 59.");
    }
    if (!isValidDateValue(eventDate)) return msg("raceEventErr", "Choose a valid event date.");
    if (eventDate > localDateValue(new Date())) return msg("raceEventErr", "Event results cannot be dated in the future.");
    var timeSeconds = hours * 3600 + minutes * 60 + seconds;
    if (!timeSeconds) return msg("raceEventErr", "Enter a finish time greater than zero.");
    var nextEvents = raceEvents.slice();
    nextEvents.push({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      owner: account.u, name: name, distanceKm: distanceKm, timeSeconds: timeSeconds,
      eventDate: eventDate, createdAt: Date.now()
    });
    if (!save("cr_events", nextEvents)) return msg("raceEventErr", "Could not save this event result on your device. Free browser storage and try again.");
    raceEvents = nextEvents;
    renderRaceEvents(account);
    $("raceEventDialog").close();
    msg("raceEventStatus", "Event result saved.");
  });
  $("raceEventsList").addEventListener("click", function (event) {
    var button = event.target.closest && event.target.closest("button[data-event-id]");
    if (!button) return;
    var account = who();
    if (!account || isAdmin(account)) return;
    var nextEvents = raceEvents.filter(function (record) {
      return record.id !== button.dataset.eventId || record.owner !== account.u;
    });
    if (nextEvents.length === raceEvents.length) return;
    if (!save("cr_events", nextEvents)) return msg("raceEventsErr", "Could not remove this event result from your device.");
    raceEvents = nextEvents;
    msg("raceEventErr", "");
    msg("raceEventsErr", "");
    msg("raceEventStatus", "Event result removed.");
    renderRaceEvents(account);
  });
  $("adminOpenCalc").addEventListener("click", function () { document.body.classList.remove("admin-mode"); $("tabCalc").click(); });
  $("adminOpenPlan").addEventListener("click", function () { document.body.classList.remove("admin-mode"); $("tabPlan").click(); });
  $("adminOpenSinglets").addEventListener("click", function () {
    if (!isAdmin(who())) return msg("adminDashboardErr", "Only the administrator can open singlet publishing.");
    document.body.classList.remove("admin-mode");
    $("tabSinglet").click();
  });
  $("singletBackToAdmin").addEventListener("click", function () {
    if (!isAdmin(who())) return;
    $("tabTeam").click();
  });
  $("singletUploadForm").addEventListener("submit", function (event) {
    event.preventDefault();
    $("singletUploadError").hidden = true;
    $("singletUploadStatus").hidden = true;
    if (!isAdmin(who())) {
      $("singletUploadError").textContent = "Only the administrator can post a singlet design.";
      $("singletUploadError").hidden = false;
      return;
    }
    if (singletLoadError) {
      $("singletUploadError").textContent = "Saved designs could not be loaded. Reload the page before posting.";
      $("singletUploadError").hidden = false;
      return;
    }
    if (singletDesigns.length >= MAX_SINGLET_DESIGNS) {
      $("singletUploadError").textContent = "Remove an older design before posting another (maximum 20).";
      $("singletUploadError").hidden = false;
      return;
    }
    var file = $("singletDesignFile").files && $("singletDesignFile").files[0];
    if (!file) {
      $("singletUploadError").textContent = "Choose a singlet image to post.";
      $("singletUploadError").hidden = false;
      return;
    }
    if (["image/jpeg", "image/png", "image/webp"].indexOf(file.type.toLowerCase()) < 0) {
      $("singletUploadError").textContent = "Choose a JPG, PNG, or WebP image.";
      $("singletUploadError").hidden = false;
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      $("singletUploadError").textContent = "Choose an image smaller than 8 MB.";
      $("singletUploadError").hidden = false;
      return;
    }
    var reader = new FileReader();
    reader.onerror = function () {
      $("singletUploadError").textContent = "The selected image could not be read.";
      $("singletUploadError").hidden = false;
    };
    reader.onload = function () {
      if (typeof reader.result !== "string") {
        $("singletUploadError").textContent = "The selected image could not be read.";
        $("singletUploadError").hidden = false;
        return;
      }
      var image = new Image();
      image.onerror = function () {
        $("singletUploadError").textContent = "That image could not be decoded. Try a different file.";
        $("singletUploadError").hidden = false;
      };
      image.onload = function () {
        if (!image.width || !image.height || image.width * image.height > 40000000) {
          $("singletUploadError").textContent = "Choose an image with valid dimensions and fewer than 40 megapixels.";
          $("singletUploadError").hidden = false;
          return;
        }
        var scale = Math.min(1, 1280 / Math.max(image.width, image.height));
        var canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        var context = canvas.getContext("2d");
        if (!context) {
          $("singletUploadError").textContent = "Could not prepare this image in the browser.";
          $("singletUploadError").hidden = false;
          return;
        }
        var imageData;
        try {
          context.fillStyle = "#fff";
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          imageData = canvas.toDataURL("image/jpeg", 0.82);
        } catch (error) {
          $("singletUploadError").textContent = "Could not prepare this image in the browser.";
          $("singletUploadError").hidden = false;
          return;
        }
        if (imageData.length > MAX_SINGLET_IMAGE_DATA_LENGTH) {
          $("singletUploadError").textContent = "This image is still too large after compression. Choose a smaller image.";
          $("singletUploadError").hidden = false;
          return;
        }
        if (!isAdmin(who())) {
          $("singletUploadError").textContent = "Your admin session ended before the image could be posted.";
          $("singletUploadError").hidden = false;
          return;
        }
        var title = $("singletDesignName").value.trim();
        if (!title) {
          title = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 60) || "Team singlet design";
        }
        var design = {
          id: "singlet-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
          title: title,
          image: imageData,
          createdAt: Date.now()
        };
        var nextDesigns = singletDesigns.concat([design]);
        if (singletImageDataLength(nextDesigns) > MAX_SINGLET_TOTAL_DATA_LENGTH) {
          $("singletUploadError").textContent = "The singlet image storage limit has been reached. Remove an older design first.";
          $("singletUploadError").hidden = false;
          return;
        }
        if (!save("cr_singlet_designs", nextDesigns)) {
          $("singletUploadError").textContent = "Could not save this design in browser storage. No post was added.";
          $("singletUploadError").hidden = false;
          return;
        }
        singletDesigns = nextDesigns;
        singletLoadError = "";
        renderSingletGallery();
        $("singletUploadForm").reset();
        $("singletUploadStatus").textContent = "Design saved; syncing to Supabase.";
        $("singletUploadStatus").hidden = false;
        if (!recordAdminAction("Posted singlet design", title)) {
          $("singletUploadStatus").textContent += " Audit history could not be saved.";
        }
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
  $("adminClearPinForm").addEventListener("submit", function (e) {
    e.preventDefault();
    msg("adminClearErr", "");
    if (!isAdmin(who())) return msg("adminClearErr", "Only the administrator can set the clear PIN.");
    if (!window.crypto || !crypto.subtle) return msg("adminClearErr", "This browser cannot securely save a PIN. Open the site over HTTPS.");
    var pin = $("adminClearPin").value.trim();
    if (!/^\d{4}$/.test(pin)) return msg("adminClearErr", "Enter exactly 4 digits for the clear PIN.");
    if (pin !== $("adminClearPinConfirm").value.trim()) return msg("adminClearErr", "The PIN entries do not match.");
    var pinSalt = salt();
    hash(pin, pinSalt).then(function (pinHash) {
      if (!save("cr_clear_pin", { s: pinSalt, h: pinHash })) return msg("adminClearErr", "Could not save the clear PIN on this device.");
      $("adminClearPin").value = "";
      $("adminClearPinConfirm").value = "";
      var auditSaved = recordAdminAction("Updated data-clear PIN", "");
      $("adminClearPinStatus").textContent = "Clear PIN saved on this browser. Enter it to confirm a clear." +
        (auditSaved ? "" : " Audit history could not be saved.");
    }).catch(function () {
      msg("adminClearErr", "Could not secure the clear PIN. Try again.");
    });
  });
  $("adminClearAll").addEventListener("click", function () {
    msg("adminClearErr", "");
    if (!isAdmin(who())) return msg("adminClearErr", "Only the administrator can clear data.");
    var pinRecord = load("cr_clear_pin", null);
    if (!pinRecord || typeof pinRecord.s !== "string" || typeof pinRecord.h !== "string") {
      return msg("adminClearErr", "Set a 4-digit clear PIN before clearing data.");
    }
    if (!window.crypto || !crypto.subtle) return msg("adminClearErr", "This browser cannot verify the PIN. Open the site over HTTPS.");
    var enteredPin = window.prompt("Enter your 4-digit clear PIN to continue.");
    if (enteredPin === null) return;
    if (!/^\d{4}$/.test(enteredPin)) return msg("adminClearErr", "Enter exactly 4 digits.");
    hash(enteredPin, pinRecord.s).then(function (pinHash) {
      if (pinHash !== pinRecord.h) return msg("adminClearErr", "That clear PIN is incorrect. No data was changed.");
      if (!window.confirm("Permanently remove all team profiles, training plans, race results, and coaching suggestions? Supabase accounts, the audit log, and your clear PIN will stay.")) return;
      var currentAdmin = who();
      if (!currentAdmin || !isAdmin(currentAdmin)) {
        return msg("adminClearErr", "Could not verify the current admin account. No data was changed.");
      }
      var previousMembers = members, previousProgress = progressRecords, previousEvents = raceEvents, previousCoachNotes = coachNotes;
      if (!save("cr_members", [])) return msg("adminClearErr", "Could not clear team profiles on this device.");
      if (!save("cr_progress", [])) {
        if (!save("cr_members", previousMembers)) return msg("adminClearErr", "Could not clear progress or restore team profiles. Reload and check saved data.");
        return msg("adminClearErr", "Could not clear training progress. No data was cleared.");
      }
      if (!save("cr_events", [])) {
        var membersRestoredFromEvents = save("cr_members", previousMembers), progressRestoredFromEvents = save("cr_progress", previousProgress);
        if (!membersRestoredFromEvents || !progressRestoredFromEvents) return msg("adminClearErr", "Could not clear event results or restore all team data. Reload and check saved data.");
        return msg("adminClearErr", "Could not clear event results. No data was cleared.");
      }
      if (!save("cr_coach_notes", {})) {
        var membersRestoredFromNotes = save("cr_members", previousMembers);
        var progressRestoredFromNotes = save("cr_progress", previousProgress);
        var eventsRestoredFromNotes = save("cr_events", previousEvents);
        if (!membersRestoredFromNotes || !progressRestoredFromNotes || !eventsRestoredFromNotes) {
          return msg("adminClearErr", "Could not clear coaching suggestions or restore all team data. Reload and check saved data.");
        }
        return msg("adminClearErr", "Could not clear coaching suggestions. No data was cleared.");
      }
      members = [];
      progressRecords = [];
      raceEvents = [];
      coachNotes = {};
      setAdminPanel("overview");
      render();
      var auditSaved = recordAdminAction("Cleared member and team data", "");
      $("adminClearPinStatus").textContent = "Team profiles, training plans, race results, and coaching suggestions cleared. Supabase accounts, audit history, and your clear PIN remain." +
        (auditSaved ? "" : " Audit history could not be saved.");
    }).catch(function () {
      msg("adminClearErr", "Could not verify the clear PIN. No data was changed.");
    });
  });

  /* member form */
  function stopEdit() { editId = null; photo = "";["mName", "mRole", "mLocation", "mGoal", "mBio", "mPhoto"].forEach(function (i) { $(i).value = ""; }); $("mTitle").textContent = "Add a team member"; $("mBtn").textContent = "Save member"; $("mCancel").hidden = true; msg("mErr", ""); }
  function startEdit(m) {
    $("tabProfile").click(); editId = m.id; photo = m.photo || ""; $("mName").value = m.name; $("mRole").value = m.role || ""; $("mLocation").value = m.location || ""; $("mGoal").value = m.goal || ""; $("mBio").value = m.bio || "";
    $("profileAccess").showModal(); $("authIn").hidden = false; $("mTitle").hidden = false;
    $("mForm").hidden = false; $("memberProfileNote").hidden = true;
    $("mTitle").textContent = "Edit " + m.name; $("mBtn").textContent = "Save changes"; $("mCancel").hidden = false; $("mName").focus();
  }
  $("editMyProfile").addEventListener("click", function () {
    var account = who(), member = account && memberFor(account.u);
    if (member) startEdit(member);
  });
  $("memberMakePlan").addEventListener("click", function () { $("tabPlan").click(); });
  $("mCancel").addEventListener("click", function () { stopEdit(); render(); });
  $("profileAccess").addEventListener("cancel", function (event) {
    event.preventDefault();
    if (!editId) return;
    stopEdit(); render();
  });
  $("mPhoto").addEventListener("change", function () {
    var f = this.files[0]; if (!f) return;
    if (!/^image\//.test(f.type)) { msg("mErr", "Choose an image file."); this.value = ""; return; }
    var r = new FileReader();
    r.onload = function () {
      var im = new Image();
      im.onload = function () {
        var sc = Math.min(1, 320 / Math.max(im.width, im.height)), cv = document.createElement("canvas");
        cv.width = Math.round(im.width * sc); cv.height = Math.round(im.height * sc);
        cv.getContext("2d").drawImage(im, 0, 0, cv.width, cv.height); photo = cv.toDataURL("image/jpeg", 0.8); msg("mErr", "");
      };
      im.onerror = function () { msg("mErr", "That image could not be read."); };
      im.src = r.result;
    };
    r.readAsDataURL(f);
  });
  $("mForm").addEventListener("submit", function (e) {
    e.preventDefault(); var u = who(); if (!u) return;
    var adminActor = isAdmin(u), wasEditing = !!editId;
    var name = $("mName").value.trim();
    if (!name) return msg("mErr", "Enter a name.");
    var data = { name: name, role: $("mRole").value.trim(), location: $("mLocation").value.trim(), goal: $("mGoal").value.trim(), bio: $("mBio").value.trim(), photo: photo };
    var editedMember = null, previousData = null;
    if (editId) {
      editedMember = members.filter(function (x) { return x.id === editId; })[0];
      if (!editedMember || !can(editedMember)) return msg("mErr", "You can\u2019t edit this card.");
      previousData = Object.assign({}, editedMember);
      Object.assign(editedMember, data);
    } else {
      if (u.role !== "admin" && members.some(function (x) { return x.owner === u.u; })) return msg("mErr", "You already have a card. Edit it instead.");
      data.id = Date.now().toString(36); data.owner = u.u; data.createdAt = Date.now(); members.push(data);
    }
    if (!save("cr_members", members)) {
      if (editedMember) Object.assign(editedMember, previousData);
      else members.pop();
      return msg("mErr", "Could not save your profile on this device. Your saved profile was left unchanged; free browser storage and try again.");
    }
    stopEdit(); render();
    if (adminActor && !recordAdminAction(wasEditing ? "Updated team profile" : "Created team profile", name)) {
      msg("adminDashboardErr", "Profile saved, but audit history could not be saved.");
    }
  });
  render();
  if (!supabaseClient) {
    setCloudSyncStatus("Supabase could not load. Check your internet connection and reload.", true);
  } else {
    supabaseClient.auth.onAuthStateChange(function (event, session) {
      if (event === "TOKEN_REFRESHED") return;
      if (event === "PASSWORD_RECOVERY") {
        window.setTimeout(function () { $("passwordRecoveryDialog").showModal(); }, 0);
      }
      window.setTimeout(function () { loadCloudState(session); }, 0);
    });
    supabaseClient.auth.getSession().then(function (result) {
      if (result.error) throw result.error;
      return loadCloudState(result.data.session);
    }).catch(function (error) {
      setCloudSyncStatus("Could not check your Supabase session. Try reloading the page.", true);
      console.error("Supabase session check failed:", error);
    });
  }
})();
