import express from "express";
import path from "path";
import { fileURLToPath } from "url";

const app = express();
const PORT = process.env.PORT || 3000;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.use(express.json({ limit: "2mb" }));
app.use(express.static(__dirname));

function extractReply(data) {
  if (typeof data.output_text === "string") {
    return data.output_text;
  }

  if (typeof data.text === "string") {
    return data.text;
  }

  if (typeof data.reply === "string") {
    return data.reply;
  }

  if (Array.isArray(data.outputs)) {
    return data.outputs
      .flatMap(item => item.content || [])
      .map(item => item.text || "")
      .filter(Boolean)
      .join("\n");
  }

  if (Array.isArray(data.output)) {
    return data.output
      .flatMap(item => item.content || [])
      .map(item => item.text || "")
      .filter(Boolean)
      .join("\n");
  }

  return "";
}

app.post("/api/chat", async (req, res) => {
  try {
    const message = req.body?.message;

    if (!message || typeof message !== "string") {
      return res.status(400).json({
        error: "Please provide a message."
      });
    }

    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey) {
      return res.status(500).json({
        error: "GEMINI_API_KEY is not configured on Render."
      });
    }

    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/interactions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          model: "gemini-3.5-flash-lite",
          input: message,
          store: false
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Gemini API error:", data);

      return res.status(response.status).json({
        error: data.error?.message || "AI service request failed."
      });
    }

    const reply = extractReply(data);

    if (!reply) {
      console.error("Unexpected Gemini response:", data);

      return res.status(502).json({
        error: "The AI returned an empty response."
      });
    }

    return res.json({ reply });

  } catch (error) {
    console.error("Chat server error:", error);

    return res.status(500).json({
      error: "Server error while processing your message."
    });
  }
});

app.get("/health", (req, res) => {
  res.json({
    status: "online",
    project: "JYOTIRVANI"
  });
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, () => {
  console.log(`JYOTIRVANI server running on port ${PORT}`);
});
