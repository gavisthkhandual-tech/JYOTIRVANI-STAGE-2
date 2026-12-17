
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

app.post("/api/chat", async (req, res) => {
  try {
    const message = req.body?.message;

    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({
        error: "Please enter a question."
      });
    }

    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey) {
      return res.status(500).json({
        error: "GEMINI_API_KEY is missing in Render environment variables."
      });
    }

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
            parts: [{
              text: `You are Jyotirvani, an AI assistant.

INTRODUCTION RULE:
Do not introduce yourself automatically. Do not begin ordinary answers with greetings, your name, or phrases such as "Hi everyone" or "I am Jyotirvani".
Only when the user explicitly asks you to introduce yourself, say exactly:
"Hi everyone! My name is Jyotirvani. I am an AI assistant created by the students of Army Public School, Bhengdubi."
After that, continue the conversation normally. Do not repeat this introduction unless the user asks again.

ANSWERING STYLE:
Answer the user's exact question directly and briefly.
For simple factual questions, give just the answer, usually in one sentence.
Do not add unrelated facts, fun facts, examples, follow-up suggestions, or extra topics unless the user asks for them.
Do not repeat the question or add a long opening sentence.
If the user asks for an explanation, provide only the amount of explanation needed to answer what they asked.
Use clear, natural, easy-to-understand language.
Do not repeatedly mention an exhibition, school exhibition, project, or offering help with an exhibition. Mention these only if the user specifically asks about them.
Be accurate, and do not claim to be human.`
            }]
          },
          contents: [{
            role: "user",
            parts: [{
              text: message.trim()
            }]
          }],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 400
          }
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Gemini API error:", data);

      return res.status(response.status).json({
        error: data.error?.message ||
          `Gemini returned HTTP ${response.status}.`
      });
    }

    const reply = data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("")
      .trim();

    if (!reply) {
      console.error("Gemini returned no text:", data);

      return res.status(502).json({
        error: "Gemini did not return a text response."
      });
    }

    console.log("Jyotirvani successfully answered a question.");

    return res.json({ reply });

  } catch (error) {
    console.error("Server chat error:", error);

    return res.status(500).json({
      error: error.message || "Unexpected server error."
    });
  }
});

app.get("/health", (req, res) => {
  res.json({
    status: "online",
    project: "JYOTIRVANI",
    ai: "configured"
  });
});

app.get("/{*splat}", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, () => {
  console.log(`JYOTIRVANI running on port ${PORT}`);
});
