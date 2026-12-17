/**
 * Kuzatuv filtrlari (minimal bo'sh o'rin soni va poyezd vagon turi) hamda natijalarni filtrlash yordamchilari.
 */

export const MIN_SEAT_OPTIONS = [1, 2, 3, 4];

export const CAR_TYPE_OPTIONS = [
  { key: "all", label: "Barchasi" },
  { key: "platskart", label: "Плацкарт", keywords: ["плацкарт"] },
  { key: "kupe", label: "Купе", keywords: ["купе"] },
  { key: "sv", label: "Люкс / СВ", keywords: ["люкс", "св"] },
  { key: "seated", label: "O'tirish", keywords: ["сидяч", "эконом", "бизнес", "vip"] },
];

export function getCarTypeOption(key) {
  return CAR_TYPE_OPTIONS.find((opt) => opt.key === key) || CAR_TYPE_OPTIONS[0];
}

export function matchesCarTypeFilter(car, carTypeKey) {
  if (!carTypeKey || carTypeKey === "all") return true;
  const option = getCarTypeOption(carTypeKey);
  if (!option.keywords) return true;

  const text = `${car.type || ""} ${car.typeShow || ""}`.toLowerCase();
  return option.keywords.some((kw) => text.includes(kw));
}

export function filterWatchItems(watch, availableItems) {
  const minSeats = Math.max(1, Number(watch.minSeats ?? 1));
  const carType = watch.carType || "all";

  if (watch.transportType === "train") {
    return availableItems
      .map((train) => {
        const matchingCars = (train.availableCars ?? []).filter((car) =>
          matchesCarTypeFilter(car, carType),
        );
        const matchingSeats = matchingCars.reduce(
          (sum, car) => sum + Math.max(0, Number(car.freeSeats ?? 0)),
          0,
        );
        return {
          ...train,
          availableCars: matchingCars,
          availableSeats: matchingSeats,
        };
      })
      .filter((train) => train.availableSeats >= minSeats);
  }

  return availableItems.filter((trip) => trip.availableSeats >= minSeats);
}

export function formatWatchFilterSummary(watch) {
  const parts = [];
  const minSeats = Number(watch.minSeats ?? 1);
  if (minSeats > 1) {
    parts.push(`${minSeats}+ o'rin`);
  }
  if (watch.transportType === "train" && watch.carType && watch.carType !== "all") {
    parts.push(getCarTypeOption(watch.carType).label);
  }
  return parts.join(" • ");
}
