const ns = "http://www.w3.org/2000/svg";

export function drawChart(container, points, field = "value") {
  container.replaceChildren();
  if (!points?.length) {
    const empty = document.createElement("div");
    empty.className = "chart-empty";
    empty.textContent = "Waiting for persisted sensor samples";
    container.append(empty);
    return;
  }
  const rows = points.filter((point) => Number.isFinite(Number(point[field])));
  if (!rows.length) {
    const empty = document.createElement("div");
    empty.className = "chart-empty";
    empty.textContent = "No readings in this time range";
    container.append(empty);
    return;
  }
  const values = rows.map((point) => Number(point[field]));
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = Math.max(hi - lo, Math.abs(hi) * 0.04, 0.01);
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 900 230");
  svg.setAttribute("preserveAspectRatio", "none");
  for (let i = 0; i < 4; i += 1) {
    const line = document.createElementNS(ns, "line");
    const y = 18 + i * 62;
    line.setAttribute("x1", "0");
    line.setAttribute("x2", "900");
    line.setAttribute("y1", String(y));
    line.setAttribute("y2", String(y));
    line.setAttribute("class", "chart-grid");
    svg.append(line);
  }
  const coords = values.map((value, index) => {
    const x = values.length === 1 ? 450 : 12 + (index / (values.length - 1)) * 876;
    const y = 202 - ((value - lo) / span) * 170;
    return [x, y];
  });
  const polyline = document.createElementNS(ns, "polyline");
  const linePoints = coords.map(([x, y]) => `${x},${y}`).join(" ");
  polyline.setAttribute("points", linePoints);
  polyline.setAttribute("class", "chart-line");
  svg.append(polyline);
  const area = document.createElementNS(ns, "polygon");
  area.setAttribute("points", `12,208 ${linePoints} 888,208`);
  area.setAttribute("class", "chart-area");
  svg.insertBefore(area, polyline);
  container.append(svg);
  container.title = `Observed ${rows.length} samples · range ${lo.toFixed(2)} to ${hi.toFixed(2)}`;
}
