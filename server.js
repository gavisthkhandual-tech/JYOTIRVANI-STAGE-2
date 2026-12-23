import express from "express";
import path from "node:path";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const app = express();
const PORT = Number(process.env.PORT || 3000);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, "zenthix.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
app.use(express.json({ limit: "2mb" }));
app.use(express.static(__dirname));

// Each browser workspace owns its chats and Study Rooms. Every chat, room and chapter
// has a separate memory field and message table. Never fetch context by ID alone.
db.exec(`
CREATE TABLE IF NOT EXISTS chats (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, title TEXT NOT NULL,
 memory TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chats_workspace ON chats(workspace_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS chat_messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
 role TEXT NOT NULL CHECK(role IN ('user','assistant')), content TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_messages ON chat_messages(chat_id, id);
CREATE TABLE IF NOT EXISTS study_rooms (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, title TEXT NOT NULL, book_name TEXT NOT NULL DEFAULT '',
 memory TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rooms_workspace ON study_rooms(workspace_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS study_chapters (
 id TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES study_rooms(id) ON DELETE CASCADE,
 title TEXT NOT NULL, memory TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chapters_room ON study_chapters(room_id, created_at);
CREATE TABLE IF NOT EXISTS study_messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL REFERENCES study_rooms(id) ON DELETE CASCADE,
 chapter_id TEXT NOT NULL REFERENCES study_chapters(id) ON DELETE CASCADE,
 role TEXT NOT NULL CHECK(role IN ('user','assistant')), content TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_study_messages ON study_messages(chapter_id, id);
CREATE TABLE IF NOT EXISTS study_notes (
 id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL REFERENCES study_rooms(id) ON DELETE CASCADE,
 chapter_id TEXT REFERENCES study_chapters(id) ON DELETE CASCADE, content TEXT NOT NULL, created_at TEXT NOT NULL
);
`);

const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const CHAT_SYSTEM = `You are the AI Teacher inside ZENTHIX, an educational AI teaching system. Answer accurately, clearly and naturally. Use the supplied conversation memory and recent messages only as context for this conversation. Do not claim to remember information that is not supplied. Do not reveal or use another chat's or Study Room's context. Do not introduce yourself unless asked.`;
const SCENE_SYSTEM = `You are ZEX (Zero-latency Engine X), ZENTHIX's educational 3D scene planner. Return one valid JSON object only, with an objects array. No markdown or text outside JSON. Keep science accurate and visuals understandable.`;
const now = () => new Date().toISOString();
const id = () => randomUUID();
const validId = v => typeof v === "string" && /^[a-zA-Z0-9_-]{8,80}$/.test(v);
const getChat = db.prepare("SELECT * FROM chats WHERE id=? AND workspace_id=?");
const getRoom = db.prepare("SELECT * FROM study_rooms WHERE id=? AND workspace_id=?");
const getChapter = db.prepare("SELECT c.* FROM study_chapters c JOIN study_rooms r ON r.id=c.room_id WHERE c.id=? AND c.room_id=? AND r.workspace_id=?");

async function gemini(contents, systemInstruction = CHAT_SYSTEM, config = {}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw Object.assign(new Error("GEMINI_API_KEY is missing in the hosting environment."), { status: 503 });
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: systemInstruction }] }, contents,
      generationConfig: { temperature: 0.65, maxOutputTokens: 900, ...config } })
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error?.message || `Gemini returned HTTP ${response.status}.`), { status: response.status });
  const text = data.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("").trim();
  if (!text) throw Object.assign(new Error("The AI returned an empty response."), { status: 502 });
  return text;
}

function recentChat(chatId, limit = 24) {
  return db.prepare("SELECT role, content FROM chat_messages WHERE chat_id=? ORDER BY id DESC LIMIT ?").all(chatId, limit).reverse();
}
function recentStudy(chapterId, limit = 24) {
  return db.prepare("SELECT role, content FROM study_messages WHERE chapter_id=? ORDER BY id DESC LIMIT ?").all(chapterId, limit).reverse();
}
async function updateMemory(table, recordId, oldMemory, history) {
  const transcript = history.slice(-30).map(m => `${m.role}: ${m.content}`).join("\n");
  const prompt = `Update the concise persistent memory for THIS conversation only. Keep stable learning preferences, topics covered, explanations already given, current progress, unresolved questions and where to resume. Do not invent facts. Maximum 180 words. Previous memory:\n${oldMemory || "(none)"}\n\nRecent conversation:\n${transcript}\n\nReturn only the updated memory.`;
  const memory = await gemini([{ role: "user", parts: [{ text: prompt }] }], "You maintain a concise factual conversation memory. Never include information from any other conversation.", { temperature: 0.2, maxOutputTokens: 260 });
  db.prepare(`UPDATE ${table} SET memory=?, updated_at=? WHERE id=?`).run(memory.slice(0, 4000), now(), recordId);
}

app.get("/health", (_req, res) => res.json({ status: "online", project: "ZENTHIX", database: "connected", model: MODEL }));

// Independent Live AI Studio chats
app.get("/api/chats", (req, res) => {
  const workspaceId = req.query.workspaceId;
  if (!validId(workspaceId)) return res.status(400).json({ error: "Invalid workspace ID." });
  res.json({ chats: db.prepare("SELECT id,title,created_at,updated_at FROM chats WHERE workspace_id=? ORDER BY updated_at DESC").all(workspaceId) });
});
app.post("/api/chats", (req, res) => {
  const { workspaceId, title = "New chat" } = req.body || {};
  if (!validId(workspaceId)) return res.status(400).json({ error: "Invalid workspace ID." });
  const chatId = id(), timestamp = now();
  db.prepare("INSERT INTO chats(id,workspace_id,title,created_at,updated_at) VALUES(?,?,?,?,?)").run(chatId, workspaceId, String(title).slice(0,100), timestamp, timestamp);
  res.status(201).json({ chat: { id: chatId, title, created_at: timestamp, updated_at: timestamp }, messages: [] });
});
app.get("/api/chats/:chatId", (req, res) => {
  const workspaceId = req.query.workspaceId;
  if (!validId(workspaceId)) return res.status(400).json({ error: "Invalid workspace ID." });
  const chat = getChat.get(req.params.chatId, workspaceId);
  if (!chat) return res.status(404).json({ error: "Chat not found in this workspace." });
  const messages = db.prepare("SELECT role,content,created_at FROM chat_messages WHERE chat_id=? ORDER BY id").all(chat.id);
  res.json({ chat: { id: chat.id, title: chat.title, memory: chat.memory, created_at: chat.created_at, updated_at: chat.updated_at }, messages });
});
app.delete("/api/chats/:chatId", (req, res) => {
  const workspaceId = req.query.workspaceId;
  if (!validId(workspaceId) || !getChat.get(req.params.chatId, workspaceId)) return res.status(404).json({ error: "Chat not found." });
  db.prepare("DELETE FROM chats WHERE id=? AND workspace_id=?").run(req.params.chatId, workspaceId);
  res.json({ deleted: true });
});
app.post("/api/chat", async (req, res) => {
  try {
    const { workspaceId, chatId, message, mode = "chat" } = req.body || {};
    if (!validId(workspaceId) || !validId(chatId) || typeof message !== "string" || !message.trim()) return res.status(400).json({ error: "workspaceId, chatId and message are required." });
    const chat = getChat.get(chatId, workspaceId);
    if (!chat) return res.status(404).json({ error: "This chat does not belong to the active workspace." });
    if (mode === "scene") {
      const reply = await gemini([{ role: "user", parts: [{ text: message.trim() }] }], SCENE_SYSTEM, { temperature: 0.2, maxOutputTokens: 3000, responseMimeType: "application/json" });
      const parsed = JSON.parse(reply);
      if (!parsed || !Array.isArray(parsed.objects)) throw new Error("Scene JSON must contain an objects array.");
      return res.json({ reply });
    }
    const timestamp = now();
    db.prepare("INSERT INTO chat_messages(chat_id,role,content,created_at) VALUES(?,?,?,?)").run(chatId, "user", message.trim(), timestamp);
    const history = recentChat(chatId);
    const contents = [];
    if (chat.memory) contents.push({ role: "user", parts: [{ text: `Private memory for this chat only:\n${chat.memory}` }] });
    for (const item of history) contents.push({ role: item.role === "assistant" ? "model" : "user", parts: [{ text: item.content }] });
    const reply = await gemini(contents);
    db.prepare("INSERT INTO chat_messages(chat_id,role,content,created_at) VALUES(?,?,?,?)").run(chatId, "assistant", reply, now());
    db.prepare("UPDATE chats SET updated_at=? WHERE id=?").run(now(), chatId);
    const count = db.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE chat_id=?").get(chatId).n;
    if (count >= 12 && count % 12 === 0) {
      try { await updateMemory("chats", chatId, chat.memory, recentChat(chatId, 30)); }
      catch (e) { console.warn("Chat memory refresh skipped:", e.message); }
    }
    res.json({ reply, chatId });
  } catch (error) { console.error("Chat API:", error); res.status(error.status || 500).json({ error: error.message || "Unexpected server error." }); }
});

// StudySphere: each room has its own memory; every chapter has its own isolated memory/history.
app.get("/api/study/rooms", (req, res) => {
  const workspaceId = req.query.workspaceId;
  if (!validId(workspaceId)) return res.status(400).json({ error: "Invalid workspace ID." });
  res.json({ rooms: db.prepare("SELECT id,title,book_name,created_at,updated_at FROM study_rooms WHERE workspace_id=? ORDER BY updated_at DESC").all(workspaceId) });
});
app.post("/api/study/rooms", (req, res) => {
  const { workspaceId, title = "New Study Room", bookName = "" } = req.body || {};
  if (!validId(workspaceId)) return res.status(400).json({ error: "Invalid workspace ID." });
  const roomId = id(), timestamp = now();
  db.prepare("INSERT INTO study_rooms(id,workspace_id,title,book_name,created_at,updated_at) VALUES(?,?,?,?,?,?)").run(roomId, workspaceId, String(title).slice(0,120), String(bookName).slice(0,200), timestamp, timestamp);
  res.status(201).json({ room: { id: roomId, title, book_name: bookName, created_at: timestamp } });
});
app.get("/api/study/rooms/:roomId", (req, res) => {
  const workspaceId = req.query.workspaceId;
  const room = validId(workspaceId) && getRoom.get(req.params.roomId, workspaceId);
  if (!room) return res.status(404).json({ error: "Study Room not found." });
  const chapters = db.prepare("SELECT id,title,created_at,updated_at FROM study_chapters WHERE room_id=? ORDER BY created_at").all(room.id);
  res.json({ room: { id: room.id, title: room.title, book_name: room.book_name, memory: room.memory }, chapters });
});
app.post("/api/study/rooms/:roomId/chapters", (req, res) => {
  const { workspaceId, title } = req.body || {};
  const room = validId(workspaceId) && getRoom.get(req.params.roomId, workspaceId);
  if (!room) return res.status(404).json({ error: "Study Room not found." });
  if (typeof title !== "string" || !title.trim()) return res.status(400).json({ error: "Chapter title is required." });
  const chapterId = id(), timestamp = now();
  db.prepare("INSERT INTO study_chapters(id,room_id,title,created_at,updated_at) VALUES(?,?,?,?,?)").run(chapterId, room.id, title.trim().slice(0,160), timestamp, timestamp);
  res.status(201).json({ chapter: { id: chapterId, title: title.trim(), created_at: timestamp } });
});
app.get("/api/study/rooms/:roomId/chapters/:chapterId", (req, res) => {
  const { workspaceId } = req.query;
  const chapter = validId(workspaceId) && getChapter.get(req.params.chapterId, req.params.roomId, workspaceId);
  if (!chapter) return res.status(404).json({ error: "Chapter not found in this Study Room." });
  res.json({ chapter: { id: chapter.id, title: chapter.title, memory: chapter.memory }, messages: recentStudy(chapter.id, 10000), notes: db.prepare("SELECT id,content,created_at FROM study_notes WHERE chapter_id=? ORDER BY id").all(chapter.id) });
});
app.post("/api/study/rooms/:roomId/chapters/:chapterId/messages", async (req, res) => {
  try {
    const { workspaceId, message } = req.body || {};
    const chapter = validId(workspaceId) && getChapter.get(req.params.chapterId, req.params.roomId, workspaceId);
    if (!chapter) return res.status(404).json({ error: "Chapter not found in this Study Room." });
    if (typeof message !== "string" || !message.trim()) return res.status(400).json({ error: "Message is required." });
    const room = getRoom.get(req.params.roomId, workspaceId);
    db.prepare("INSERT INTO study_messages(room_id,chapter_id,role,content,created_at) VALUES(?,?,?,?,?)").run(room.id, chapter.id, "user", message.trim(), now());
    const history = recentStudy(chapter.id);
    const contents = [];
    if (room.memory) contents.push({ role: "user", parts: [{ text: `Private Study Room memory:\n${room.memory}` }] });
    if (chapter.memory) contents.push({ role: "user", parts: [{ text: `Private memory for this chapter only:\n${chapter.memory}` }] });
    contents.push({ role: "user", parts: [{ text: `Study Room: ${room.title}. Book: ${room.book_name || "not specified"}. Chapter: ${chapter.title}. Prefer the uploaded book's content when book retrieval is connected.\n` }] });
    for (const item of history) contents.push({ role: item.role === "assistant" ? "model" : "user", parts: [{ text: item.content }] });
    const reply = await gemini(contents, CHAT_SYSTEM + " This is an isolated StudySphere chapter. Stay within this chapter's context unless the learner asks otherwise.");
    db.prepare("INSERT INTO study_messages(room_id,chapter_id,role,content,created_at) VALUES(?,?,?,?,?)").run(room.id, chapter.id, "assistant", reply, now());
    db.prepare("UPDATE study_chapters SET updated_at=? WHERE id=?").run(now(), chapter.id);
    db.prepare("UPDATE study_rooms SET updated_at=? WHERE id=?").run(now(), room.id);
    const count = db.prepare("SELECT COUNT(*) AS n FROM study_messages WHERE chapter_id=?").get(chapter.id).n;
    if (count >= 12 && count % 12 === 0) {
      try { await updateMemory("study_chapters", chapter.id, chapter.memory, recentStudy(chapter.id, 30)); }
      catch (e) { console.warn("Chapter memory refresh skipped:", e.message); }
    }
    res.json({ reply, roomId: room.id, chapterId: chapter.id });
  } catch (error) { console.error("StudySphere API:", error); res.status(error.status || 500).json({ error: error.message || "Unexpected server error." }); }
});
app.post("/api/study/rooms/:roomId/notes", (req, res) => {
  const { workspaceId, chapterId = null, content } = req.body || {};
  const room = validId(workspaceId) && getRoom.get(req.params.roomId, workspaceId);
  if (!room) return res.status(404).json({ error: "Study Room not found." });
  if (chapterId && !getChapter.get(chapterId, room.id, workspaceId)) return res.status(404).json({ error: "Chapter not found." });
  if (typeof content !== "string" || !content.trim()) return res.status(400).json({ error: "Note content is required." });
  const result = db.prepare("INSERT INTO study_notes(room_id,chapter_id,content,created_at) VALUES(?,?,?,?)").run(room.id, chapterId, content.trim(), now());
  res.status(201).json({ note: { id: result.lastInsertRowid, content: content.trim() } });
});

app.get("/{*splat}", (_req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.listen(PORT, () => console.log(`ZENTHIX listening on ${PORT}; persistent database: ${path.join(DATA_DIR, "zenthix.sqlite")}`));
