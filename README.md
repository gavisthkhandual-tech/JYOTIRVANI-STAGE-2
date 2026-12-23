# ZENTHIX — isolated memory foundation (v1.1)

This package preserves the existing AI Teacher avatar, voice, wake/standby and animation foundation while adding persistent, isolated conversation storage.

## Included in this package

- Existing ZENTHIX avatar/chat frontend and 21 bundled VRMA animations.
- New chat creation and switching in Live AI Studio.
- Separate persistent history and rolling AI memory for every chat.
- StudySphere backend API for Study Rooms, chapters, chapter-specific messages, memory and notes.
- SQLite database with foreign-key ownership relationships and cascade deletion.
- Memory refresh after each 12 stored messages in a chat/chapter. Recent messages are also included in the next AI request.

## Important scope limits

This is a working memory/storage foundation, not the complete ZENTHIX roadmap. StudySphere has backend endpoints but does not yet have its complete book-upload, PDF indexing, OCR, chapter-navigation and study-room frontend. Asset Library, Ready-made Models, ZEX Scanner, automatic rigging and the full procedural 3D lesson renderer are not implemented in this package. The existing scene endpoint remains a planner, not a complete scene renderer.

The frontend currently creates a browser workspace ID in localStorage. This separates chats in that browser profile, but it is **not account authentication**. Do not use this as a secure multi-user product until real sign-in and server-side user authentication/authorization are added. Anyone who obtains a workspace ID could potentially access that workspace.

## Run locally

1. Install Node.js 20 or newer.
2. In this folder run `npm install`.
3. Set `GEMINI_API_KEY` in your terminal environment. Do not paste it into chat or commit it to GitHub.
4. Optionally set `GEMINI_MODEL` (default: `gemini-2.5-flash`).
5. Run `npm start` and open the local URL shown by the server (normally `http://localhost:3000`).

The SQLite database is created automatically in `DATA_DIR` (default `./data`).

## Render deployment — persistence is essential

A normal Render web service filesystem is ephemeral. To retain chat memory across deploys/restarts:

1. Add a **Persistent Disk** to the Render service.
2. Set its mount path to `/var/data`.
3. Add environment variable `DATA_DIR=/var/data`.
4. Add `GEMINI_API_KEY` as a Render environment variable. Do not put the key in frontend code or this repository.
5. Set the Node runtime to Node 20 or newer; build command `npm install`; start command `npm start`.

Without a mounted persistent disk (or another persistent database), SQLite data may be lost when the hosting service is replaced or redeployed.

## API overview

### Live AI Studio
- `GET /api/chats?workspaceId=...`
- `POST /api/chats` body: `{ "workspaceId": "...", "title": "..." }`
- `GET /api/chats/:chatId?workspaceId=...`
- `DELETE /api/chats/:chatId?workspaceId=...`
- `POST /api/chat` body: `{ "workspaceId": "...", "chatId": "...", "message": "..." }`

### StudySphere
- `GET /api/study/rooms?workspaceId=...`
- `POST /api/study/rooms` body: `{ "workspaceId": "...", "title": "...", "bookName": "..." }`
- `GET /api/study/rooms/:roomId?workspaceId=...`
- `POST /api/study/rooms/:roomId/chapters` body: `{ "workspaceId": "...", "title": "Chapter 1" }`
- `GET /api/study/rooms/:roomId/chapters/:chapterId?workspaceId=...`
- `POST /api/study/rooms/:roomId/chapters/:chapterId/messages` body: `{ "workspaceId": "...", "message": "..." }`
- `POST /api/study/rooms/:roomId/notes` body: `{ "workspaceId": "...", "chapterId": "...", "content": "..." }`

Every StudySphere chapter has its own history and rolling memory. Chapter messages are never fetched by chapter ID alone: the API verifies the workspace, room and chapter relationship.

## Validation status

JavaScript syntax and ZIP integrity are checked before delivery. This package has not been live-tested against your Render service, Gemini API key, browser microphone or the actual VRM animation playback. Configure the persistent disk before relying on long-term memory.
