/**
 * Loyihaning asosiy modullari (sana validatsiyasi, filtrlar, parallellik, retry, kuzatuv va user bloklash) uchun avtomatik testlar.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "checkticket-test-"));
process.env.LOG_DIR = path.join(tempDir, "logs");
process.env.WATCHES_FILE = path.join(tempDir, "watches.json");
process.env.USERS_FILE = path.join(tempDir, "users.json");
process.env.MAX_WATCHES_PER_USER = "5";
process.env.ATTO_MAX_RETRIES = "2";
process.env.ATTO_RETRY_DELAY_MS = "5";

const { addDaysToDateStr, formatDateDdMmYyyy, getTodayDateStr, validateTravelDate } = await import(
  "../src/utils/date.js"
);
const { filterWatchItems, formatWatchFilterSummary } = await import("../src/utils/filters.js");
const { runWithConcurrency } = await import("../src/utils/concurrency.js");
const { attoClient, checkAvailableTrips, isRetryableAttoError } = await import(
  "../src/service/ticket.service.js"
);
const { isTelegramBlockedError } = await import("../src/service/telegram.service.js");
const { addWatch, canUserAddWatch, removeWatch, toggleWatchPause, updateWatch } = await import(
  "../src/service/watch.service.js"
);
const { getBlockedChatIds, markUserBlocked, markUserUnblocked, syncUsersFromWatches } =
  await import("../src/service/user.service.js");
const { closeLogger } = await import("../src/utils/logger.js");

after(async () => {
  await closeLogger();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("date utils", () => {
  it("normalizes ISO and DD.MM.YYYY dates and rejects invalid ones", () => {
    const today = getTodayDateStr();
    const target = addDaysToDateStr(today, 5);
    const dmy = formatDateDdMmYyyy(target);

    assert.deepEqual(validateTravelDate(target, 183), { valid: true, date: target });
    assert.deepEqual(validateTravelDate(dmy, 183), { valid: true, date: target });
    assert.equal(validateTravelDate("2020-01-01", 183).valid, false);
    assert.equal(validateTravelDate("2026-02-30", 183).valid, false);
    assert.equal(validateTravelDate("not-a-date", 183).valid, false);
  });
});

describe("filters", () => {
  it("filters trains by minSeats and carType", () => {
    const trains = [
      {
        number: "080Ф",
        availableCars: [
          { type: "Плацкартный", typeShow: "Плацкартный", freeSeats: "1", amount: 200000 },
          { type: "Купе", typeShow: "Купе", freeSeats: "3", amount: 300000 },
        ],
        availableSeats: 4,
      },
    ];

    const kupe2 = filterWatchItems({ transportType: "train", minSeats: 2, carType: "kupe" }, trains);
    const plat2 = filterWatchItems(
      { transportType: "train", minSeats: 2, carType: "platskart" },
      trains,
    );

    assert.equal(kupe2.length, 1);
    assert.equal(kupe2[0].availableSeats, 3);
    assert.equal(plat2.length, 0);
    assert.equal(
      formatWatchFilterSummary({ transportType: "train", minSeats: 2, carType: "kupe" }),
      "2+ o'rin • Купе",
    );
  });
});

describe("concurrency and retry", () => {
  it("limits concurrent workers and preserves result order", async () => {
    let active = 0;
    let peak = 0;
    const out = await runWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 10));
      active -= 1;
      return n * 10;
    });

    assert.equal(peak <= 2, true);
    assert.deepEqual(out, [10, 20, 30, 40, 50]);
  });

  it("retries transient ATTO errors and skips 4xx client errors", async () => {
    assert.equal(isRetryableAttoError({ code: "ECONNABORTED" }), true);
    assert.equal(isRetryableAttoError({ response: { status: 503 } }), true);
    assert.equal(isRetryableAttoError({ response: { status: 429 } }), true);
    assert.equal(isRetryableAttoError({ response: { status: 409 } }), false);

    const originalAdapter = attoClient.defaults.adapter;
    let calls = 0;
    try {
      attoClient.defaults.adapter = async (cfg) => {
        calls += 1;
        if (calls < 3) {
          const err = new Error("timeout");
          err.code = "ECONNABORTED";
          err.config = cfg;
          throw err;
        }
        return {
          status: 200,
          statusText: "OK",
          headers: {},
          config: cfg,
          data: { success: true, data: { trips: [{ trip_id: 1, seats_count: 40, sold_seats_count: 35 }] } },
        };
      };

      const res = await checkAvailableTrips({
        fromNameEn: "Tashkent",
        toNameEn: "Angor",
        date: "2026-12-25",
      });
      assert.equal(calls, 3);
      assert.equal(res.availableTrips.length, 1);
      assert.equal(res.availableTrips[0].availableSeats, 5);
    } finally {
      attoClient.defaults.adapter = originalAdapter;
    }
  });
});

describe("watches and users lifecycle", () => {
  before(() => {
    fs.rmSync(process.env.WATCHES_FILE, { force: true });
    fs.rmSync(process.env.USERS_FILE, { force: true });
  });

  it("enforces MAX_WATCHES_PER_USER=5 and handles update/pause/delete", async () => {
    const today = getTodayDateStr();
    const createdIds = [];
    for (let i = 1; i <= 5; i += 1) {
      const res = await addWatch({
        chatId: 9001,
        transportType: "bus",
        fromNameEn: "Tashkent",
        fromNameUz: "Toshkent",
        toNameEn: "Angor",
        toNameUz: "Angor",
        date: addDaysToDateStr(today, i),
      });
      assert.equal(res.created, true);
      createdIds.push(res.watch.id);
    }

    const sixth = await addWatch({
      chatId: 9001,
      transportType: "bus",
      fromNameEn: "Tashkent",
      fromNameUz: "Toshkent",
      toNameEn: "Angor",
      toNameUz: "Angor",
      date: addDaysToDateStr(today, 10),
    });
    assert.equal(sixth.limitReached, true);
    assert.equal((await canUserAddWatch(9001)).allowed, false);

    const dupUpdate = await updateWatch(createdIds[0], 9001, {
      date: addDaysToDateStr(today, 2),
    });
    assert.equal(dupUpdate.duplicate, true);

    const paused = await toggleWatchPause(createdIds[0], 9001);
    assert.equal(paused.paused, true);

    assert.equal(await removeWatch(createdIds[0], 9001), true);
    assert.equal((await canUserAddWatch(9001)).allowed, true);
  });

  it("tracks blocked users and unblocks on /start", async () => {
    assert.equal(isTelegramBlockedError(new Error("403: Forbidden: bot was blocked by the user")), true);
    assert.equal(isTelegramBlockedError(new Error("ETIMEDOUT")), false);

    await syncUsersFromWatches({
      getChat: async ({ chat_id }) => ({ id: chat_id, first_name: "Test", username: "test_u" }),
    });
    await markUserBlocked(9001);
    assert.equal((await getBlockedChatIds()).has(9001), true);

    await markUserUnblocked(9001);
    assert.equal((await getBlockedChatIds()).has(9001), false);
  });
});
