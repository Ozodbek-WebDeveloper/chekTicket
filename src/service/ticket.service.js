/**
 * ATTO Avtobus va Poyezd API laridan bekatlar hamda reyslarni retry bilan oladi, keshlaydi va bo'sh o'rinlarni hisoblaydi.
 */
import axios from "axios";
import { config } from "../config/env.js";
import { formatDateDdMmYyyy } from "../utils/date.js";
import { filterWatchItems } from "../utils/filters.js";
import { logger } from "../utils/logger.js";

const STATIONS_CACHE_TTL_MS = 15 * 60 * 1000;

let busStationsCache = { data: null, expiresAt: 0 };
let railwayStationsCache = { data: null, expiresAt: 0 };
let busStationsInFlight = null;
let railwayStationsInFlight = null;

export const attoClient = axios.create({
  timeout: config.atto.timeoutMs,
  headers: config.atto.headers,
});

function getEndpointPath(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return String(url || "");
  }
}

export function isRetryableAttoError(error) {
  const status = error?.response?.status;
  if (!status) return true;
  return status === 429 || status >= 500;
}

attoClient.interceptors.request.use((reqConfig) => {
  reqConfig._meta = {
    startedAt: Date.now(),
    endpoint: getEndpointPath(reqConfig.url),
  };
  logger.info("ATTO_HTTP_REQ", `GET ${reqConfig._meta.endpoint}`, {
    params: reqConfig.params || {},
  });
  return reqConfig;
});

attoClient.interceptors.response.use(
  (res) => {
    const meta = res.config?._meta || { startedAt: Date.now(), endpoint: getEndpointPath(res.config?.url) };
    const durationMs = Date.now() - meta.startedAt;
    const payload = res.data?.data;
    const itemsCount = payload?.trips?.length ?? payload?.items?.length ?? payload?.stations?.from?.length;

    logger.info("ATTO_HTTP_RES", `GET ${meta.endpoint} ${res.status} (${durationMs}ms)`, {
      params: res.config?.params || {},
      success: Boolean(res.data?.success),
      ...(itemsCount !== undefined ? { itemsCount } : {}),
    });
    return res;
  },
  (error) => {
    const meta = error.config?._meta || { startedAt: Date.now(), endpoint: getEndpointPath(error.config?.url) };
    const durationMs = Date.now() - meta.startedAt;
    logger.error("ATTO_HTTP_ERR", `GET ${meta.endpoint} FAILED (${durationMs}ms)`, {
      params: error.config?.params || {},
      error,
    });
    return Promise.reject(error);
  },
);

export function getAvailableSeats(trip) {
  const total = Number(trip.seats_count ?? 0);
  const sold = Number(trip.sold_seats_count ?? 0);
  return Math.max(0, total - sold);
}

export function getTrainFreeSeats(train) {
  return (train.cars ?? []).reduce((sum, car) => {
    return sum + Math.max(0, Number(car.freeSeats ?? 0));
  }, 0);
}

function getRetryDelayMs(attempt) {
  const base = Number(process.env.ATTO_RETRY_DELAY_MS ?? config.atto.retryDelayMs ?? 700);
  const jitter = Math.floor(Math.random() * 200);
  return base * 2 ** attempt + jitter;
}

async function fetchAttoGet(url, params) {
  const maxRetries = Number(process.env.ATTO_MAX_RETRIES ?? config.atto.maxRetries ?? 2);
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await attoClient.get(url, { params });
      if (!res.data?.success) {
        throw new Error(`ATTO API xatosi (${url}): ${JSON.stringify(res.data)}`);
      }
      return res.data.data;
    } catch (error) {
      lastError = error;
      if (attempt >= maxRetries || !isRetryableAttoError(error)) {
        break;
      }

      const delayMs = getRetryDelayMs(attempt);
      logger.warn("ATTO_HTTP_RETRY", `Retrying ${getEndpointPath(url)} (${attempt + 1}/${maxRetries}) in ${delayMs}ms`, {
        params: params || {},
        reason: error.code || error.response?.status || error.message,
      });
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw lastError;
}

function normalizeStationsPayload(payload) {
  const rawLocationsFrom = payload?.locations?.from ?? [];
  const rawLocationsTo = payload?.locations?.to ?? [];
  const stationsFrom = (payload?.stations?.from ?? []).map((s, idx) => ({ ...s, _idx: idx }));
  const stationsTo = (payload?.stations?.to ?? []).map((s, idx) => ({ ...s, _idx: idx }));

  const fromLocationIds = new Set(stationsFrom.map((s) => s.location_id));
  const toLocationIds = new Set(stationsTo.map((s) => s.location_id));

  return {
    locations: {
      from: rawLocationsFrom.filter((loc) => fromLocationIds.has(loc.id)),
      to: rawLocationsTo.filter((loc) => toLocationIds.has(loc.id)),
    },
    stations: {
      from: stationsFrom,
      to: stationsTo,
    },
    activeDays: Number(payload?.settings?.active_days ?? 180),
  };
}

export async function fetchStations(forceRefresh = false) {
  if (!forceRefresh && busStationsCache.data && Date.now() < busStationsCache.expiresAt) {
    logger.debug("ATTO_CACHE", "HIT bus_stations");
    return busStationsCache.data;
  }

  if (!busStationsInFlight) {
    busStationsInFlight = fetchAttoGet(config.atto.stationsUrl)
      .then((data) => {
        const normalized = normalizeStationsPayload(data);
        busStationsCache = { data: normalized, expiresAt: Date.now() + STATIONS_CACHE_TTL_MS };
        return normalized;
      })
      .finally(() => {
        busStationsInFlight = null;
      });
  }

  return busStationsInFlight;
}

export async function fetchRailwayStations(forceRefresh = false) {
  if (!forceRefresh && railwayStationsCache.data && Date.now() < railwayStationsCache.expiresAt) {
    logger.debug("ATTO_CACHE", "HIT railway_stations");
    return railwayStationsCache.data;
  }

  if (!railwayStationsInFlight) {
    railwayStationsInFlight = fetchAttoGet(config.atto.railwaysStationsUrl, { search: "" })
      .then((data) => {
        const items = (data?.items ?? []).map((item, idx) => ({ ...item, _idx: idx }));
        railwayStationsCache = { data: items, expiresAt: Date.now() + STATIONS_CACHE_TTL_MS };
        return items;
      })
      .finally(() => {
        railwayStationsInFlight = null;
      });
  }

  return railwayStationsInFlight;
}

export async function checkAvailableTrips({ fromNameEn, toNameEn, date }) {
  const data = await fetchAttoGet(config.atto.tripsUrl, { fromNameEn, toNameEn, date });
  const trips = data?.trips ?? [];
  const availableTrips = trips
    .map((trip) => ({
      ...trip,
      itemId: String(trip.trip_id),
      availableSeats: getAvailableSeats(trip),
    }))
    .filter((trip) => trip.availableSeats > 0);

  return { trips, availableTrips };
}

export async function checkAvailableTrains({ fromCode, toCode, fromName, toName, date }) {
  const data = await fetchAttoGet(config.atto.railwaysSearchUrl, {
    stationFrom: fromCode,
    stationTo: toCode,
    transportType: "train",
    fromName,
    toName,
    depDate: formatDateDdMmYyyy(date),
    _updTime: Date.now(),
  });

  const trains = data?.items ?? [];
  const availableTrains = trains
    .map((train) => ({
      ...train,
      itemId: `${train.number}_${train.departure?.localTime || ""}`,
      availableCars: (train.cars ?? []).filter((car) => Number(car.freeSeats ?? 0) > 0),
      availableSeats: getTrainFreeSeats(train),
    }))
    .filter((train) => train.availableSeats > 0);

  return { trains, availableTrains };
}

export async function fetchRouteAvailability(watch) {
  if (watch.transportType === "train") {
    const { trains, availableTrains } = await checkAvailableTrains({
      fromCode: watch.fromCode,
      toCode: watch.toCode,
      fromName: watch.fromName,
      toName: watch.toName,
      date: watch.date,
    });
    return { totalCount: trains.length, rawAvailableItems: availableTrains };
  }

  const { trips, availableTrips } = await checkAvailableTrips({
    fromNameEn: watch.fromNameEn,
    toNameEn: watch.toNameEn,
    date: watch.date,
  });
  return { totalCount: trips.length, rawAvailableItems: availableTrips };
}

export async function checkWatchAvailability(watch) {
  const { totalCount, rawAvailableItems } = await fetchRouteAvailability(watch);
  return {
    totalCount,
    availableItems: filterWatchItems(watch, rawAvailableItems),
  };
}
