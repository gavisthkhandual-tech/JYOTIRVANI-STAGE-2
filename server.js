
import express from "express";
import path from "path";
import { fileURLToPath } from "url";

const app = express();
const PORT = process.env.PORT || 3000;
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const API_KEY =
  process.env.GEMINI_API_KEY ||
  process.env.GOOGLE_API_KEY ||
  process.env.API_KEY;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.use(express.json({ limit: "1mb" }));
app.use(express.static(__dirname));

const CHAT_SYSTEM_INSTRUCTION = `
You are Jyoti, the friendly, accurate educational AI assistant inside JYOTIRVANI.
Explain concepts clearly and naturally. Adapt explanations to the questioner's level.
For science, distinguish established facts from simplified models. Never invent measurements,
sources, or observations. Use concise answers unless the user asks for detail.
Do not claim to have performed real-world actions or tested hardware.
`;

const SCENE_SYSTEM_INSTRUCTION = `
You are the scene-planning engine for JYOTIRVANI's interactive Three.js educational visualizer.
The user message contains a question and a precise JSON scene schema. Return ONLY one valid JSON
object matching that schema. Never return JavaScript, HTML, markdown, comments, or explanations
outside JSON.

Build a useful, recognisable educational model with named, independently controllable components.
Prefer detailed procedural shapes where appropriate: gear, spring/helix, pipe/tube, lathe, capsule,
torus knot, plus standard sphere, box, cylinder, cone, torus and line. Use material presets such as
metal, copper, glass, plastic, rubber and glow. Use labels sparingly. Add animations only when they
teach the mechanism: rotation, reciprocation, orbit, pulse, movement or glow. Animation targets must
match existing object names exactly.

Be scientifically careful. Do not invent precise dimensions. If the model is schematic, say so in
the summary. Keep all geometry within the requested scene bounds. Use separate objects for parts
that should be independently animated or revealed. A transparent outer shell can support a cutaway.
If the topic is not naturally a physical object, create a meaningful spatial diagram rather than
unrelated decorative shapes. Return a valid, non-empty objects array.
`;

function extractText(data) {
  return (data?.candidates?.[0]?.content?.parts || [])
    .map((part) => typeof part.text === "string" ? part.text : "")
    .join("")
    .trim();
}

function extractJsonObject(text) {
  const source = String(text || "")
    .replace(/```(?:json)?/gi, "")
    .replace(/```/g, "")
    .trim();

  const start = source.indexOf("{");
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < source.length; i++) {
    const ch = source[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }

    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;

      if (depth === 0) {
        try {
          return JSON.parse(source.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}

function validateScene(scene) {
  if (
    !scene ||
    typeof scene !== "object" ||
    !Array.isArray(scene.objects) ||
    scene.objects.length === 0
  ) {
    throw new Error(
      "The scene planner returned an empty or invalid objects array."
    );
  }

  const allowedTypes = new Set([
    "sphere",
    "box",
    "cylinder",
    "cone",
    "torus",
    "line",
    "capsule",
    "gear",
    "spring",
    "helix",
    "pipe",
    "tube",
    "torusknot",
    "lathe"
  ]);

  const allowedAnimations = new Set([
    "rotate",
    "spin",
    "pulse",
    "move",
    "bob",
    "orbit",
    "glow",
    "flash"
  ]);

  const cleanObjects = scene.objects
    .slice(0, 60)
    .filter(
      (item) =>
        item &&
        typeof item === "object" &&
        allowedTypes.has(String(item.type || "").toLowerCase())
    );

  if (!cleanObjects.length) {
    throw new Error(
      "The scene planner did not provide any supported geometry."
    );
  }

  const names = new Set();

  for (let i = 0; i < cleanObjects.length; i++) {
    const item = cleanObjects[i];

    let name = String(item.name || `part-${i + 1}`)
      .replace(/[^\w-]/g, "-")
      .slice(0, 48);

    if (!name || names.has(name)) {
      name = `part-${i + 1}`;
    }

    names.add(name);
    item.name = name;
  }

  const animations = Array.isArray(scene.animations)
    ? scene.animations
        .slice(0, 60)
        .filter(
          (a) =>
            a &&
            typeof a === "object" &&
            allowedAnimations.has(String(a.type || "").toLowerCase()) &&
            names.has(String(a.target || ""))
        )
    : [];

  return {
    title: String(scene.title || "3D explanation").slice(0, 80),
    summary: String(
      scene.summary || "An illustrative 3D explanation."
    ).slice(0, 500),
    objects: cleanObjects,
    animations,
    camera:
      scene.camera && typeof scene.camera === "object"
        ? scene.camera
        : {
            position: [0, 1.3, 5.6],
            target: [0, 0, 0]
          }
  };
}

async function callGemini({ message, mode }) {
  if (!API_KEY) {
    const error = new Error(
      "Missing Gemini API key. Set GEMINI_API_KEY in your hosting environment."
    );
    error.status = 500;
    throw error;
  }

  const isScene = mode === "scene";

  const systemInstruction = isScene
    ? SCENE_SYSTEM_INSTRUCTION
    : CHAT_SYSTEM_INSTRUCTION;

  const generationConfig = isScene
    ? {
        temperature: 0.25,
        topP: 0.85,
        maxOutputTokens: 6000,
        responseMimeType: "application/json"
      }
    : {
        temperature: 0.65,
        topP: 0.9,
        maxOutputTokens: 900
      };

  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/` +
    `${encodeURIComponent(MODEL)}:generateContent?key=${encodeURIComponent(API_KEY)}`;

  const payload = {
    systemInstruction: {
      parts: [{ text: systemInstruction }]
    },
    contents: [
      {
        role: "user",
        parts: [{ text: message }]
      }
    ],
    generationConfig
  };

  let lastError;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const apiMessage =
          data?.error?.message ||
          `Gemini returned HTTP ${response.status}`;

        const error = new Error(apiMessage);
        error.status = response.status;

        if (
          [429, 500, 502, 503, 504].includes(response.status) &&
          attempt < 2
        ) {
          lastError = error;

          await new Promise((resolve) =>
            setTimeout(resolve, 700 * (2 ** attempt))
          );

          continue;
        }

        throw error;
      }

      const generatedText = extractText(data);

      if (!generatedText) {
        const reason =
          data?.candidates?.[0]?.finishReason || "unknown";

        throw new Error(
          `Gemini returned no text (finish reason: ${reason}).`
        );
      }

      return generatedText;
    } catch (error) {
      lastError = error;

      if (
        error.status &&
        ![429, 500, 502, 503, 504].includes(error.status)
      ) {
        throw error;
      }

      if (attempt < 2) {
        await new Promise((resolve) =>
          setTimeout(resolve, 700 * (2 ** attempt))
        );
      }
    }
  }

  throw (
    lastError ||
    new Error("Gemini service is temporarily unavailable.")
  );
}

app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "JYOTIRVANI",
    model: MODEL
  });
});

app.post("/api/chat", async (req, res) => {
  try {
    const message =
      typeof req.body?.message === "string"
        ? req.body.message.trim()
        : "";

    const mode =
      req.body?.mode === "scene" ? "scene" : "chat";

    if (!message) {
      return res.status(400).json({
        error: "Message is required."
      });
    }

    if (message.length > 24000) {
      return res.status(413).json({
        error: "Message is too long."
      });
    }

    const generated = await callGemini({
      message,
      mode
    });

    if (mode === "scene") {
      const parsed = extractJsonObject(generated);

      if (!parsed) {
        return res.status(502).json({
          error: "The scene planner did not return valid JSON."
        });
      }

      const scene = validateScene(parsed);

      return res.json({
        reply: JSON.stringify(scene)
      });
    }

    return res.json({
      reply: generated
    });
  } catch (error) {
    console.error("JYOTIRVANI API error:", error);

    const status =
      Number.isInteger(error.status) &&
      error.status >= 400 &&
      error.status < 600
        ? error.status
        : 500;

    return res.status(status).json({
      error:
        status === 503 || status === 429
          ? "Gemini is temporarily busy. Please retry in a moment."
          : error.message || "The AI request failed."
    });
  }
});

// Express 5-compatible fallback route.
// Do not change this to app.get("*", ...).
app.get(/.*/, (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, () => {
  console.log(
    `JYOTIRVANI server listening on port ${PORT} using ${MODEL}`
  );
});
