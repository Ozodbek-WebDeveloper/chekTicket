/**
 * HTML xavfsizligi, transport belgilari hamda hudud va bekat nomlarini formatlash yordamchilari.
 */

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function getTransportIcon(type) {
  return type === "train" ? "🚆" : "🚌";
}

export function getWatchLabels(watch) {
  return {
    icon: getTransportIcon(watch.transportType),
    fromLabel: watch.fromNameUz || watch.fromName,
    toLabel: watch.toNameUz || watch.toName,
  };
}

export function formatLocationLabel(loc) {
  const raw = loc.name_uz || loc.name_en || "";
  if (loc.id === 2 || raw.toLowerCase().includes("xalqaro")) {
    return "🌍 Xalqaro reyslar";
  }
  if (raw === "Toshkent shahri") return "Toshkent sh.";
  if (raw === "Toshkent viloyati") return "Toshkent vil.";
  if (raw.startsWith("Qoraqalpogiston")) return "Qoraqalpog'iston";

  return raw.replace(/\s+viloyati?$/i, "").trim();
}

export function formatRailwayStationLabel(station) {
  const raw = (station?.name || "").trim();
  if (!raw) return "";
  return raw
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
