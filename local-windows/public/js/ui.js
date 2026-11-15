const toastRegion = document.querySelector("#toast-region");
export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
export function fmt(value) {
  if (!value) return "N/A";
  return new Date(value).toLocaleString();
}

export function num(value, places = 1) {
  if (value == null || value === "") return "N/A";
  const number = Number(value);
  if (!Number.isFinite(number)) return "N/A";
  return number.toLocaleString(undefined, { maximumFractionDigits: places });
}

export function toast(title, detail = "", critical = false) {
  const node = document.createElement("div");
  node.className = `toast${critical ? " critical" : ""}`;
  node.innerHTML = `<b>${esc(title)}</b>${detail ? `<small>${esc(detail)}</small>` : ""}`;
  toastRegion.append(node);
  setTimeout(() => node.remove(), 5200);
}

export async function runControl(control, action, onError) {
  if (!control || control.disabled) return;
  control.disabled = true;
  try { await action(); }
  catch (error) {
    onError?.(error);
    toast("Could not save change", error.message, true);
  } finally {
    if (control.isConnected) control.disabled = false;
  }
}
