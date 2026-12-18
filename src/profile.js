// Zenith profile analytics: on any Codeforces profile, charts of what that user has solved.
//   - problems solved by rating, in rank colours
//   - problems solved by tag
//   - accepted solutions per day over the last year
//   - problems tried but not solved yet, with links
//   - a solve streak with a fire next to the contest rating
// It also switches on rating comparison on the official graph (src/rating-compare.js).
(() => {
  const Z = globalThis.Zenith;
  const match = location.pathname.match(/^\/profile\/([^/?#]+)/);
  if (!Z || !Z.cfApi || !match) return;
  const handle = decodeURIComponent(match[1]);
  const el = Z.el;
  const SVG = "http://www.w3.org/2000/svg";
  const svg = (tag, attrs = {}, text) => {
    const e = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    return e;
  };

  // A day is the viewer's own calendar day, so a solve at 1 AM counts for that day.
  const dayKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

  // Each switch on the settings page takes effect at once: a block switched off is removed, leaving no gap.
  let subs = null;
  // The charts need every submission; the streak only needs recent days, so with the charts off a much
  // smaller download is enough (a big account's whole history is several megabytes).
  let analyticsOn = true;
  let subsRecent = null;
  const readSubs = () => (subs ||= Z.cfApi("user.status", { handle }));
  const readRecent = () => (analyticsOn ? readSubs() : (subsRecent ||= Z.cfApi("user.status", { handle, from: 1, count: 3000 })));
  function apply(settings) {
    analyticsOn = !!settings.profileAnalytics;
    document.documentElement.dataset.zenithCompare = settings.ratingCompare ? "on" : "off";
    const streak = document.querySelector(".zenith-streak, .zenith-streak-box");
    if (!settings.solveStreak) streak?.remove();
    else if (!streak) readRecent().then((list) => { if (!document.querySelector(".zenith-streak, .zenith-streak-box")) showStreak(list); }).catch(() => {});
    const analytics = document.querySelector(".zenith-analytics");
    if (!settings.profileAnalytics) analytics?.remove();
    else if (!analytics) start(readSubs());
  }
  Z.loadSettings().then(apply);
  Z.onSettingsChange(apply);

  // ---- Streak: consecutive days with at least one accepted solution.
  Z.solveStreak = function solveStreak(subs, now = new Date()) {
    const days = new Set();
    for (const s of subs) if (s.verdict === "OK") days.add(dayKey(new Date(s.creationTimeSeconds * 1000)));
    const step = (date, by) => { const d = new Date(date); d.setDate(d.getDate() + by); return d; };
    const today = dayKey(now);
    const solvedToday = days.has(today);
    let current = 0;
    for (let d = solvedToday ? new Date(now) : step(now, -1); days.has(dayKey(d)); d = step(d, -1)) current++;
    const sorted = [...days].sort();
    let longest = 0, run = 0, prev = null;
    for (const key of sorted) {
      const [y, m, dd] = key.split("-").map(Number);
      const date = new Date(y, m - 1, dd);
      run = prev && dayKey(step(prev, 1)) === key ? run + 1 : 1;
      longest = Math.max(longest, run);
      prev = date;
    }
    return { current, longest, solvedToday, activeDays: days.size };
  };

  function showStreak(subs) {
    const { current, longest, solvedToday } = Z.solveStreak(subs);
    const line = el("li", "zenith-streak");
    const fire = el("span", `zenith-fire${current && solvedToday ? "" : " zenith-fire-out"}`, "🔥");
    fire.setAttribute("aria-hidden", "true");
    const text = el("span", null, "Solve streak: ");
    const count = el("b", null, `${current} day${current === 1 ? "" : "s"}`);
    const note = el("span", "zenith-streak-note", current && !solvedToday
      ? ` (solve one today to keep it · best ${longest})`
      : ` (best ${longest})`);
    line.append(fire, text, count, note);
    line.title = solvedToday ? "Solved something today" : current ? "Nothing solved today yet" : "No solves yesterday or today";
    // Codeforces lists the contest rating, contribution and so on in .info ul; sit right under the rating.
    const items = [...document.querySelectorAll(".userbox .info ul li, .info ul li")];
    const rating = items.find((li) => /contest rating/i.test(li.textContent));
    if (rating) rating.after(line);
    else if (items[0]) items[0].parentNode.prepend(line);
    else {
      const userbox = document.querySelector(".userbox");
      if (!userbox) return;
      const div = el("div", "zenith-streak-box");
      div.append(...line.childNodes);
      userbox.prepend(div);
    }
  }

  function start(subsPromise) {
    const anchor = document.querySelector(".userbox")?.closest(".roundbox") || document.querySelector("#pageContent .userbox") || document.querySelector("#pageContent");
    if (!anchor) return;
    const holder = el("div", "zenith-analytics");
    const loading = box("Problem stats", el("div", "zenith-muted", "Reading submissions…"));
    holder.append(loading);
    // Below Codeforces' own rating graph when there is one, like the other profile boxes.
    // Under the official activity heatmap; the rating graph or the user box when a page has no heatmap.
    const frame = document.querySelector("[class*='_UserActivityFrame_frame']");
    const heat = frame ? (frame.closest(".roundbox") || frame) : null;
    const graph = document.getElementById("usersRatingGraphPlaceholder")?.closest(".roundbox");
    (heat || graph || anchor).after(holder);
    subsPromise.then((subs) => {
      holder.replaceChildren(...build(subs));
    }).catch((error) => {
      loading.querySelector(".zenith-muted").textContent = `Couldn't read submissions: ${error.message}`;
    });
  }

  // One box per chart, in Codeforces' own box style.
  function box(title, ...content) {
    const b = el("div", "roundbox zenith-box");
    b.append(el("div", "zenith-box-title", title), ...content);
    return b;
  }

  function build(subs) {
    const key = (p) => `${p.contestId ?? p.problemsetName ?? ""}-${p.index}`;
    const solved = new Map();
    const tried = new Map();
    const days = new Map(); // day -> { n, hardest, problems }
    for (const s of [...subs].sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds)) {
      const k = key(s.problem);
      if (s.verdict === "OK") {
        if (!solved.has(k)) {
          const problem = { ...s.problem, solvedAt: s.creationTimeSeconds };
          solved.set(k, problem);
          const day = dayKey(new Date(s.creationTimeSeconds * 1000));
          const d = days.get(day) || { n: 0, hardest: 0, problems: [] };
          d.n++;
          d.problems.push(problem);
          d.hardest = Math.max(d.hardest, s.problem.rating || 0);
          days.set(day, d);
        }
      } else if (!tried.has(k)) tried.set(k, s.problem);
    }
    const unsolved = [...tried.entries()].filter(([k]) => !solved.has(k)).map(([, p]) => p);
    const problems = [...solved.values()];
    return [
      box("Rating-Based Heatmap", heatmap(days)),
      box("Problem Ratings", ratingChart(problems)),
      box("Tags Solved", tagChart(problems)),
      box("Unsolved Problems", unsolvedList(unsolved))
    ];
  }

  // Codeforces' rating-graph colours, with a darker grey for newbie problems so they stand out from empty days.
  const cellColor = (rating) => (!rating || rating < 1200 ? "#a8a8a8" : Z.rankOf(rating).color);
  const barColor = (rating) => (rating < 1200 ? "#d3d3d3" : Z.rankOf(rating).color);

  // ---- Heatmap: one square per day; colour = the hardest problem solved that day.
  function heatmap(days) {
    const wrap = el("div", "zenith-heatmap");
    const head = el("div", "zenith-heat-head");
    const caption = el("div", "zenith-heat-caption", `problem-solving heatmap for ${handle}`);
    const select = el("select", "zenith-select");
    const years = [...new Set([...days.keys()].map((d) => Number(d.slice(0, 4))))].sort((a, b) => b - a);
    select.append(Object.assign(el("option", null, "Choose year"), { value: "" }));
    for (const y of years) select.append(Object.assign(el("option", null, String(y)), { value: String(y) }));
    head.append(caption, select);
    const chart = el("div");
    const foot = el("div", "zenith-muted small");
    const draw = () => {
      const year = Number(select.value);
      let start, end;
      if (year) { start = new Date(year, 0, 1); end = new Date(year, 11, 31); }
      else { end = new Date(); end.setHours(0, 0, 0, 0); start = new Date(end); start.setDate(start.getDate() - 364); }
      const { svgEl, total, active } = heatGrid(days, start, end);
      chart.replaceChildren(svgEl);
      foot.textContent = `${total} problems solved on ${active} days${year ? ` in ${year}` : " in the last year"}.`;
    };
    select.addEventListener("change", draw);
    draw();
    wrap.append(head, chart, foot, heatStats(days));
    return wrap;
  }

  // Totals and longest runs of solving days, all time, last year and last month, under the heatmap.
  Z.heatStats = function heatStats(days, now = new Date()) {
    const today = new Date(now); today.setHours(0, 0, 0, 0);
    const since = (n) => { const d = new Date(today); d.setDate(d.getDate() - n + 1); return dayKey(d); };
    const keys = [...days.keys()].sort();
    const window = (from) => {
      let total = 0, best = 0, run = 0, prev = null;
      for (const k of keys) {
        if (from && k < from) continue;
        total += days.get(k).n;
        const d = new Date(`${k}T00:00:00`);
        const next = prev && new Date(prev); if (next) next.setDate(next.getDate() + 1);
        run = next && dayKey(next) === k ? run + 1 : 1;
        best = Math.max(best, run);
        prev = d;
      }
      return { total, best };
    };
    return { all: window(null), year: window(since(365)), month: window(since(30)) };
  };

  function heatStats(days) {
    const st = Z.heatStats(days);
    const grid = el("div", "zenith-heat-stats");
    const cellOf = (big, small) => { const c = el("div"); c.append(el("b", null, big), el("span", null, small)); return c; };
    const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
    grid.append(
      cellOf(plural(st.all.total, "problem"), "solved for all time"),
      cellOf(plural(st.year.total, "problem"), "solved in the last year"),
      cellOf(plural(st.month.total, "problem"), "solved in the last month"),
      cellOf(plural(st.all.best, "day"), "in a row max."),
      cellOf(plural(st.year.best, "day"), "in a row for the last year"),
      cellOf(plural(st.month.best, "day"), "in a row for the last month"));
    return grid;
  }

  function heatGrid(days, start, end) {
    const cell = 18, gap = 4, left = 46, top = 26;
    const first = new Date(start);
    first.setDate(first.getDate() - first.getDay()); // the Sunday on or before the start
    const weeks = Math.ceil(((end - first) / 86400000 + 1) / 7);
    const W = left + weeks * (cell + gap), H = top + 7 * (cell + gap);
    const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "zenith-svg", role: "img", "aria-label": "Problems solved per day" });
    let total = 0, active = 0, lastMonth = -1;
    for (let d = new Date(first), i = 0; d <= end; d.setDate(d.getDate() + 1), i++) {
      if (d < start) continue;
      const week = Math.floor(i / 7), dow = d.getDay();
      const k = dayKey(d);
      const info = days.get(k);
      if (info) { total += info.n; active++; }
      const x = left + week * (cell + gap), y = top + dow * (cell + gap);
      const fill = info ? cellColor(info.hardest) : "rgba(128,128,128,0.2)";
      const rect = svg("rect", { x, y, width: cell, height: cell, fill, class: info ? "zenith-heat-on" : "zenith-heat-off" });
      if (info) {
        const label = `${k}: ${info.n} solved${info.hardest ? `, hardest ${info.hardest}` : ""}`;
        const preview = info.problems.slice(0, 5).map((p) => `${p.contestId ?? ""}${p.index} · ${p.name}`);
        if (info.n > preview.length) preview.push(`… and ${info.n - preview.length} more`);
        rect.setAttribute("aria-label", label);
        tipOn(rect, fill, label, preview);
      } else {
        rect.append(svg("title", {}, `${k}: nothing solved`));
      }
      s.append(rect);
      if (d.getMonth() !== lastMonth && (d.getDate() <= 7 || i === 0)) {
        lastMonth = d.getMonth();
        s.append(svg("text", { x: x + 4, y: top - 9, class: "zenith-axis-l" }, d.toLocaleString("en", { month: "short" })));
      }
    }
    [["Mon", 1], ["Wed", 3], ["Fri", 5]].forEach(([name, row]) => s.append(svg("text", { x: 0, y: top + row * (cell + gap) + 14, class: "zenith-axis-l" }, name)));
    return { svgEl: s, total, active };
  }

  // ---- Problem ratings: bars per 100 rating, in rank colours.
  function ratingChart(problems) {
    const counts = new Map();
    let unrated = 0;
    for (const p of problems) {
      if (p.rating) counts.set(p.rating, (counts.get(p.rating) || 0) + 1);
      else unrated++;
    }
    const ratings = [...counts.keys()].sort((a, b) => a - b);
    if (!ratings.length) return el("div", "zenith-muted", "No rated problems solved yet.");
    const bins = [];
    for (const r of ratings) bins.push([r, counts.get(r)]); // only ratings you solved: no empty bars
    const maxN = Math.max(...bins.map((b) => b[1]));
    const step = niceStep(maxN / 5);
    const top = Math.ceil(maxN / step) * step || step;
    const W = 900, H = 330, padL = 46, padR = 10, padT = 44, padB = 34;
    const plotW = W - padL - padR, plotH = H - padT - padB, slot = plotW / bins.length;
    const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "zenith-svg", role: "img", "aria-label": "Problems solved by rating" });
    s.append(svg("rect", { x: W / 2 - 92, y: 10, width: 40, height: 14, fill: "#d3d3d3", stroke: "#666", "stroke-width": 1 }), svg("text", { x: W / 2 - 44, y: 22, class: "zenith-axis-l" }, "Problems Solved"));
    for (let v = 0; v <= top; v += step) {
      const y = padT + plotH - (v / top) * plotH;
      s.append(svg("line", { x1: padL, x2: W - padR, y1: y, y2: y, class: "zenith-grid" }));
      s.append(svg("line", { x1: padL - 6, x2: padL, y1: y, y2: y, class: "zenith-grid" }));
      s.append(svg("text", { x: padL - 10, y: y + 4, "text-anchor": "end", class: "zenith-axis-l" }, String(v)));
    }
    s.append(svg("line", { x1: W - padR, x2: W - padR, y1: padT, y2: padT + plotH, class: "zenith-grid" }));
    bins.forEach(([r, n], i) => {
      const x = padL + i * slot;
      s.append(svg("line", { x1: x, x2: x, y1: padT, y2: padT + plotH + 6, class: "zenith-grid" }));
      const h = (n / top) * plotH;
      const rect = svg("rect", { x: x + slot * 0.14, y: padT + plotH - h, width: slot * 0.72, height: Math.max(h, n ? 1 : 0), fill: barColor(r), stroke: "#333", "stroke-width": 1, class: "zenith-bar" });
      const here = problems.filter((p) => p.rating === r).sort((a, b) => b.solvedAt - a.solvedAt);
      const recent = here.slice(0, 5).map((p) => `${p.contestId ?? ""}${p.index} ${p.name}`);
      tipOn(rect, barColor(r), `${r}: ${n}`, n ? [...recent, n > recent.length ? `… click the bar for all ${n}` : "click the bar for links"] : []);
      if (n) {
        rect.setAttribute("tabindex", "0");
        rect.setAttribute("role", "button");
        rect.setAttribute("aria-label", `${n} solved at ${r}, show them`);
        const open = () => showSolved(r, here);
        rect.addEventListener("click", open);
        rect.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
      }
      s.append(rect);
      s.append(svg("text", { x: x + slot / 2, y: H - 10, "text-anchor": "middle", class: "zenith-axis-l" }, String(r)));
    });
    const wrap = el("div");
    // The list under the chart: every problem of the clicked rating; click the bar again to close it.
    const panel = el("div", "zenith-solved-list");
    panel.hidden = true;
    let openRating = null;
    function showSolved(rating, list) {
      openRating = openRating === rating ? null : rating;
      panel.hidden = openRating == null;
      if (panel.hidden) return;
      const head = el("div", "zenith-solved-head");
      const search = el("input");
      search.type = "search";
      search.placeholder = "Search by name or number";
      const close = el("button", "zenith-solved-x", "×");
      close.type = "button";
      close.title = "Close";
      close.addEventListener("click", () => showSolved(rating, list));
      head.append(el("b", null, `${list.length} solved at ${rating}`), search, close);
      const items = el("div", "zenith-solved-items");
      for (const p of list) {
        const row = el("div", "zenith-solved-item");
        const a = el("a", null, `${p.contestId ?? ""}${p.index} · ${p.name}`);
        if (p.contestId != null) a.href = p.contestId >= 100000 ? `/gym/${p.contestId}/problem/${p.index}` : `/problemset/problem/${p.contestId}/${p.index}`;
        const d = new Date(p.solvedAt * 1000);
        row.append(a, el("span", "zenith-muted", `${d.toLocaleString("en", { month: "short" })} ${d.getDate()}, ${d.getFullYear()}`));
        items.append(row);
      }
      search.addEventListener("input", () => {
        const q = search.value.trim().toLowerCase();
        for (const row of items.children) row.hidden = !row.firstChild.textContent.toLowerCase().includes(q);
      });
      panel.replaceChildren(head, items);
    }
    wrap.append(s, panel);
    if (unrated) wrap.append(el("div", "zenith-muted small", `${unrated} solved problem${unrated === 1 ? " has" : "s have"} no rating yet.`));
    return wrap;
  }

  // Hover tooltip in the style of the reference charts: dark box, colour square, "label: count".
  let tipEl = null;
  function tipOn(node, colour, text, lines = []) {
    node.addEventListener("mousemove", (event) => {
      if (!tipEl) { tipEl = el("div", "zenith-chart-tip"); document.body.append(tipEl); }
      const sw = el("i"); sw.style.background = colour;
      tipEl.replaceChildren(sw, document.createTextNode(text), ...lines.map((line) => el("div", "zenith-tip-line", line)));
      tipEl.hidden = false;
      // Solved days near the latest week sit at the right edge of the chart.
      const right = window.scrollX + document.documentElement.clientWidth;
      const bottom = window.scrollY + document.documentElement.clientHeight;
      tipEl.style.left = `${Math.max(window.scrollX, Math.min(event.pageX + 14, right - tipEl.offsetWidth - 8))}px`;
      tipEl.style.top = `${Math.max(window.scrollY, Math.min(event.pageY - 16, bottom - tipEl.offsetHeight - 8))}px`;
    });
    node.addEventListener("mouseleave", () => { if (tipEl) tipEl.hidden = true; });
  }

  function niceStep(raw) {
    const mag = 10 ** Math.floor(Math.log10(Math.max(1, raw)));
    for (const m of [1, 2, 5, 10]) if (m * mag >= raw) return m * mag;
    return 10 * mag;
  }

  // ---- Tags: a ring of every tag solved, with the counts listed beside it.
  function tagChart(problems) {
    const counts = new Map();
    for (const p of problems) for (const t of p.tags || []) counts.set(t, (counts.get(t) || 0) + 1);
    const tags = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    if (!tags.length) return el("div", "zenith-muted", "No tagged problems solved yet.");
    const total = tags.reduce((sum, [, n]) => sum + n, 0);
    const hue = (i) => (370 - (i * 330) / Math.max(1, tags.length - 1)) % 360;
    const color = (i) => `hsl(${hue(i)}, 90%, 72%)`; // light page; the dark theme re-colours from --h
    const wrap = el("div", "zenith-tags-wrap");
    const R = 150, r = 70, C = 160;
    const s = svg("svg", { viewBox: `0 0 ${2 * C} ${2 * C}`, class: "zenith-donut", role: "img", "aria-label": "Problems solved by tag" });
    let angle = -Math.PI / 2;
    tags.forEach(([tag, n], i) => {
      const sweep = (n / total) * Math.PI * 2;
      const a0 = angle, a1 = angle + Math.min(sweep, Math.PI * 2 - 1e-4);
      angle += sweep;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (rad, a) => `${C + rad * Math.cos(a)} ${C + rad * Math.sin(a)}`;
      const path = svg("path", {
        d: `M ${p(R, a0)} A ${R} ${R} 0 ${large} 1 ${p(R, a1)} L ${p(r, a1)} A ${r} ${r} 0 ${large} 0 ${p(r, a0)} Z`,
        fill: color(i), stroke: "#fff", "stroke-width": 1, class: "zenith-slice"
      });
      path.style.setProperty("--h", hue(i));
      tipOn(path, color(i), `${tag}: ${n}`);
      s.append(path);
    });
    const legend = el("div", "zenith-tag-legend");
    tags.forEach(([tag, n], i) => {
      const row = el("div", "zenith-tag-item");
      const sw = el("i");
      sw.style.background = color(i);
      sw.style.setProperty("--h", hue(i));
      row.append(sw, el("span", null, `${tag} : ${n}`));
      legend.append(row);
    });
    wrap.append(s, legend);
    return wrap;
  }

  // ---- Unsolved: every problem tried but not accepted, as contest-index links.
  function unsolvedList(problems) {
    const wrap = el("div");
    wrap.append(el("div", "zenith-unsolved-count", `Count : ${problems.length}`));
    if (!problems.length) return wrap;
    const list = el("div", "zenith-unsolved");
    for (const p of problems) {
      const a = el("a", null, `${p.contestId ?? ""}-${p.index}`);
      a.href = p.contestId ? (p.contestId >= 100000 ? `/gym/${p.contestId}/problem/${p.index}` : `/contest/${p.contestId}/problem/${p.index}`) : "#";
      a.title = p.rating ? `${p.name} (${p.rating})` : p.name;
      list.append(a, " ");
    }
    wrap.append(list);
    return wrap;
  }
})();
