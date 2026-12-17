/**
 * JSON fayllarni xavfsiz navbat bilan o'qish va yozish uchun umumiy saqlash yordamchisi.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export function createJsonStore(getPath, normalizeItem = (x) => x) {
  let writeQueue = Promise.resolve();

  function resolveFilePath() {
    return path.resolve(typeof getPath === "function" ? getPath() : getPath);
  }

  async function readAll() {
    try {
      const raw = await readFile(resolveFilePath(), "utf8");
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(normalizeItem) : [];
    } catch (error) {
      if (error.code === "ENOENT") {
        return [];
      }
      throw error;
    }
  }

  async function persistAll(items) {
    const filePath = resolveFilePath();
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, JSON.stringify(items, null, 2), "utf8");
  }

  function mutate(task) {
    const next = writeQueue.then(async () => {
      const items = await readAll();
      const { nextItems, result, changed = true } = await task(items);
      if (changed) {
        await persistAll(nextItems);
      }
      return result;
    });
    writeQueue = next.catch(() => {});
    return next;
  }

  return { readAll, mutate };
}
