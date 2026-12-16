const express = require("express");
const path = require("path");

const app = express();
app.use(express.json({ limit: "1mb" }));

const PORT = process.env.PORT || 3000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

// Updated Gemini model
const GEMINI_MODEL = "gemini-3.5-flash-lite";

const SEARXNG_URL = process.env.SEARXNG_URL;

app.use(express.static(__dirname, {
  index: false,
  dotfiles: "deny"
}));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.post("/api/chat", async (req, res) => {
  try {
    if (!GEMINI_API_KEY) {
      return res.status(500).json({
        error: "Gemini API key is not configured."
      });
    }

    const message = String(req.body.message || "").trim();

    if (!message) {
      return res.status(400).json({
        error: "Please enter a message."
      });
    }

    const history = Array.isArray(req.body.history)
      ? req.body.history.slice(-10)
      : [];

    let searchContext = "Web search is not configured.";

    if (SEARXNG_URL) {
      try {
        const searchUrl = new URL("/search", SEARXNG_URL);
        searchUrl.searchParams.set("q", message);
        searchUrl.searchParams.set("format", "json");

        const searchResponse = await fetch(searchUrl);

        if (searchResponse.ok) {
          const searchData = await searchResponse.json();

          searchContext = (searchData.results || [])
            .slice(0, 6)
            .map(item =>
              `Title: ${item.title}\nURL: ${item.url}\nSummary: ${item.content}`
            )
            .join("\n\n") || "No search results found.";
        }
      } catch (error) {
        searchContext = "Web search is temporarily unavailable.";
      }
    }

    const prompt = `
You are JYOTIRVANI, a helpful and intelligent AI assistant.

Answer naturally, accurately and clearly.
Keep spoken answers reasonably concise.
Use simple language when appropriate.
Do not invent facts or pretend to have searched the web.

WEB SEARCH RESULTS:
${searchContext}

CONVERSATION HISTORY:
${history.map(item =>
  `${item.role === "model" ? "JYOTIRVANI" : "User"}: ${String(item.text || "").slice(0, 3000)}`
).join("\n")}

CURRENT USER MESSAGE:
${message}

Reply as JYOTIRVANI.
`;

    const aiResponse = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/interactions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": GEMINI_API_KEY
        },
        body: JSON.stringify({
          model: GEMINI_MODEL,
          input: prompt,
          store: false
        })
      }
    );

    const data = await aiResponse.json();

    if (!aiResponse.ok) {
      console.error("Gemini API error:", data);

      return res.status(aiResponse.status).json({
        error: data.error?.message || "Gemini request failed."
      });
    }

    const reply = (data.steps || [])
      .filter(step => step.type === "model_output")
      .flatMap(step => step.content || [])
      .filter(item => item.type === "text")
      .map(item => item.text || "")
      .join("")
      .trim();

    if (!reply) {
      return res.status(502).json({
        error: "Gemini returned no text response."
      });
    }

    res.json({
      reply,
      model: GEMINI_MODEL,
      searched: Boolean(SEARXNG_URL)
    });

  } catch (error) {
    console.error("Server error:", error);

    res.status(500).json({
      error: "The JYOTIRVANI server encountered an error."
    });
  }
});

app.listen(PORT, () => {
  console.log(`JYOTIRVANI running on port ${PORT}`);
  console.log(`Gemini model: ${GEMINI_MODEL}`);
});
