// The card's charts. Orange is loss, blue is gain, and direction says it too.
import { scaleBand, scaleLinear } from "d3-scale";
import { curveMonotoneX, line } from "d3-shape";

const NS = "http://www.w3.org/2000/svg", LEFT = 38, RIGHT = 4;
const el = (tag, a = {}, text) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (text != null) e.textContent = text; return e; };
const begin = (svg) => { const width = svg.clientWidth, height = svg.clientHeight; svg.setAttribute("viewBox", `0 0 ${width} ${height}`); svg.replaceChildren(); return { width, height }; };
export const sign = (v, n = 2) => (Math.abs(v) < 0.5 * 10 ** -n ? "0" : `${v > 0 ? "+" : "\u2212"}${Math.abs(v).toFixed(n)}`);

export const middle = (v) => { const s = v.filter((x) => x != null).sort((a, b) => a - b), m = s.length >> 1; return !s.length ? null : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// the middle of the five years around each one, then the average of three of those
export function smooth(v) {
  const m = v.map((_, i) => middle(v.slice(Math.max(0, i - 2), i + 3)));
  return m.map((_, i) => { const a = m.slice(Math.max(0, i - 1), i + 2).filter((x) => x != null); return a.length ? a.reduce((p, q) => p + q) / a.length : null; });
}

const across = (years, width) => scaleBand(years, [LEFT, width - RIGHT]).paddingInner(0.18);
export const yearAt = (years, width, px) => Math.max(0, Math.min(years.length - 1, Math.floor((px - LEFT) / across(years, width).step())));
const mid = (x, year) => x(year) + x.bandwidth() / 2;
const yearAxis = (svg, years, x, height) => { for (const y of years) if (y % 5 === 0) svg.append(el("text", { x: mid(x, y), y: height - 4, "text-anchor": "middle" }, y)); };
const yearPath = (years, x, y) => line().defined((v) => v != null).x((_, i) => mid(x, years[i])).y((v) => y(v)).curve(curveMonotoneX);

// up when the place did better than New England that year, down when it did worse
export function versus(svg, years, gaps, county) {
  const { width, height } = begin(svg), x = across(years, width), reach = Math.max(0.1, 1.05 * Math.max(...gaps.filter((v) => v != null).map(Math.abs), ...smooth(county ?? []).filter((v) => v != null).map(Math.abs)));
  const y = scaleLinear([-reach, reach], [height - 22, 4]);
  for (const v of y.ticks(4)) {
    if (v !== 0) svg.append(el("path", { class: "grid", d: `M${LEFT} ${y(v)}H${width - RIGHT}` })); // nothing is drawn across the middle
    svg.append(el("text", { x: LEFT - 6, y: y(v) + 4, "text-anchor": "end" }, sign(v)));
  }
  years.forEach((year, i) => { const g = gaps[i]; if (g != null) svg.append(el("rect", { class: `bar ${g < 0 ? "worse" : "better"}`, "data-year": year, x: x(year), y: y(Math.max(0, g)), width: x.bandwidth(), height: Math.max(1, Math.abs(y(g) - y(0))) })); });
  yearAxis(svg, years, x, height);
  if (county) svg.append(el("path", { class: "trend county", d: yearPath(years, x, y)(smooth(county)) ?? "" }));
  svg.append(el("path", { class: "trend", d: yearPath(years, x, y)(smooth(gaps)) ?? "" }));
}

// every place's density, smoothed, one line each
export function lines(svg, years, places) {
  const { width, height } = begin(svg), x = across(years, width), all = places.map((p) => smooth(p.nbr)), v = all.flat().filter((q) => q != null);
  const m = (Math.min(...v) + Math.max(...v)) / 2, half = Math.max(0.06, (Math.max(...v) - Math.min(...v)) * 0.6), y = scaleLinear([m - half, m + half], [height - 22, 4]);
  for (const t of y.ticks(4)) svg.append(el("path", { class: "grid", d: `M${LEFT} ${y(t)}H${width - RIGHT}` }), el("text", { x: LEFT - 6, y: y(t) + 4, "text-anchor": "end" }, t.toFixed(2)));
  yearAxis(svg, years, x, height);
  svg.append(el("path", { class: "cursor" }));
  places.forEach((p, i) => svg.append(el("path", { class: `level ${p.kind}${p.on ? " on" : ""}`, d: yearPath(years, x, y)(all[i]) ?? "" })));
}
export const cursor = (svg, years, year) => svg.querySelector(".cursor")?.setAttribute("d", `M${mid(across(years, svg.clientWidth), year)} 4V${svg.clientHeight - 22}`);

// how many of the place's pixels lost or gained, and by how much
export function changed(svg, steps) {
  const { width, height } = begin(svg), total = steps.reduce((a, b) => a + b, 0) || 1, x = scaleLinear([-0.5, 0.5], [LEFT, width - RIGHT]), y = scaleLinear([0, Math.max(...steps) / total], [height - 22, 4]);
  for (const t of y.ticks(3)) svg.append(el("path", { class: "grid", d: `M${LEFT} ${y(t)}H${width - RIGHT}` }), el("text", { x: LEFT - 6, y: y(t) + 4, "text-anchor": "end" }, `${Math.round(t * 100)}%`));
  steps.forEach((n, i) => { const a = -0.5 + i * 0.05; if (n) svg.append(el("rect", { class: `bin ${i === 9 || i === 10 ? "near" : i < 10 ? "worse" : "better"}`, x: x(a) + 1, y: y(n / total), width: x(a + 0.05) - x(a) - 2, height: Math.max(1, y(0) - y(n / total)) })); });
  for (const [v, text, anchor] of [[-0.5, "loss", "start"], [0, "no change", "middle"], [0.5, "gain", "end"]]) svg.append(el("text", { x: x(v), y: height - 4, "text-anchor": anchor }, text));
}

// the change since 2000, one bar a place
export function change(svg, places) {
  const { width, height } = begin(svg), names = Math.min(150, width * 0.42), band = scaleBand(places.map((_, i) => i), [0, height]).padding(0.28);
  const reach = Math.max(0.05, ...places.map((p) => Math.abs(p.value ?? 0))), x = scaleLinear([-reach, reach], [names + 48, width - 48]);
  places.forEach((p, i) => {
    const y = band(i), h = band.bandwidth(), v = p.value;
    const name = el("text", { class: p.on ? "name on" : "name", x: 0, y: y + h / 2 + 4 }, p.name.length > 21 ? `${p.name.slice(0, 20)}\u2026` : p.name);
    svg.append(name);
    if (v == null) return;
    svg.append(el("rect", { class: `bin ${v < 0 ? "worse" : "better"}`, x: Math.min(x(0), x(v)), y, width: Math.max(1, Math.abs(x(v) - x(0))), height: h }), el("text", { x: x(v) + (v < 0 ? -6 : 6), y: y + h / 2 + 4, "text-anchor": v < 0 ? "end" : "start" }, sign(v)));
  });
}
