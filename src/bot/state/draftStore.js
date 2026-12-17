/**
 * Har bir chat uchun chipta kuzatuvi yaratish jarayonidagi vaqtinchalik holatni (draft) saqlaydi.
 */
const drafts = new Map();

export function getDraft(chatId) {
  if (!drafts.has(chatId)) {
    drafts.set(chatId, { step: "idle" });
  }
  return drafts.get(chatId);
}

export function findDraft(chatId) {
  return drafts.get(chatId);
}

export function resetDraft(chatId, initial = {}) {
  const next = { step: "idle", ...initial };
  drafts.set(chatId, next);
  return next;
}

export function clearDraft(chatId) {
  drafts.delete(chatId);
}
