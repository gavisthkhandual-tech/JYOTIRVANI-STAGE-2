import express from "express";
import path from "path";
import { fileURLToPath } from "url";

const app = express();
const PORT = process.env.PORT || 3000;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.use(express.json({ limit: "2mb" }));
app.use(express.static(__dirname));

const MODEL = "gemini-3.5-flash-lite";

const CHAT_SYSTEM_INSTRUCTION = `You are Jyotirvani, an AI assistant.

INTRODUCTION RULE:
Do not introduce yourself automatically.
Only when explicitly asked, say exactly:
"Hi everyone! My name is Jyotirvani. I am an AI assistant created by the students of Army Public School, Bhengdubi."

ANSWERING STYLE:
Answer directly and briefly.
Use clear, natural, easy-to-understand language.
Be accurate and do not claim to be human.
Do not add unrelated facts or unnecessary greetings.`;

const SCENE_SYSTEM_INSTRUCTION = `You are the scene-planning engine for JYOTIRVANI, an educational 3D visualizer.
Return one valid JSON object only.
Do not include markdown fences, explanations, greetings, or text outside the JSON.
Use only the object types and fields requested by the user's scene instructions.
Keep the scene scientifically sensible and visually understandable.
If detailed geometry is unsuitable, create a simple explanatory representation.`;

app.post("/api/chat", async (req, res) => {
  try {
    const message = req.body?.message;
    const mode = req.body?.mode === "scene" ? "scene" : "chat";

    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ error: "Please enter a question." });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({
        error: "GEMINI_API_KEY is missing in Render environment variables."
      });
    }

    const isScene = mode === "scene";
    const generationConfig = isScene
      ? {
          temperature: 0.2,
          maxOutputTokens: 3000,
          responseMimeType: "application/json"
        }
      : {
          temperature: 0.7,
          maxOutputTokens: 400
        };

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: isScene ? SCENE_SYSTEM_INSTRUCTION : CHAT_SYSTEM_INSTRUCTION }]
          },
          contents: [{
            role: "user",
            parts: [{ text: message.trim() }]
          }],
          generationConfig
        })
      }
    );

    const data = await response.json();
    if (!response.ok) {
      console.error(`Gemini ${mode} API error:`, data);
      return res.status(response.status).json({
        error: data.error?.message || `Gemini returned HTTP ${response.status}.`
      });
    }

    const candidate = data.candidates?.[0];
    const reply = candidate?.content?.parts
      ?.map(part => part.text || "")
      .join("")
      .trim();

    if (!reply) {
      console.error(`Gemini ${mode} returned no text:`, data);
      return res.status(502).json({
        error: candidate?.finishReason
          ? `Gemini returned no text. Finish reason: ${candidate.finishReason}`
          : "Gemini did not return a text response."
      });
    }

    if (isScene) {
      try {
        const parsed = JSON.parse(reply);
        if (!parsed || !Array.isArray(parsed.objects)) {
          throw new Error("The JSON does not contain an objects array.");
        }
      } catch (error) {
        console.error("Invalid scene JSON:", reply);
        return res.status(502).json({
          error: `Scene planner returned invalid JSON. ${error.message}`
        });
      }
      console.log("JYOTIRVANI generated a 3D scene specification.");
    } else {
      console.log("Jyotirvani successfully answered a question.");
    }

    return res.json({ reply });
  } catch (error) {
    console.error("Server chat error:", error);
    return res.status(500).json({
      error: error.message || "Unexpected server error."
    });
  }
});

app.get("/health", (req, res) => {
  res.json({ status: "online", project: "JYOTIRVANI", ai: "configured" });
});

app.get("/{*splat}", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, () => {
  console.log(`JYOTIRVANI running on port ${PORT}`);
});
