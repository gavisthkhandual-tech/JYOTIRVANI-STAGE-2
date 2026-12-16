
const express = require("express");
const path = require("path");

const app = express();
app.use(express.json({ limit: "1mb" }));

const PORT = process.env.PORT || 3000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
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
        error: "AI service is not configured."
      });
    }

    const message = String(req.body.message || "").trim();

    if (!message) {
      return res.status(400).json({
        error: "Please enter a message."
      });
    }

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

    const history = Array.isArray(req.body.history)
      ? req.body.history.slice(-10)
      : [];

    const prompt = `
You are JYOTIRVANI, a helpful voice assistant.
Answer clearly and accurately.
Use the web search results when relevant.
If search is unavailable, do not pretend you searched.
For current facts, explain uncertainty when necessary.

WEB SEARCH RESULTS:
${searchContext}

CONVERSATION:
${history.map(item =>
  `${item.role === "model" ? "Assistant" : "User"}: ${String(item.text || "").slice(0, 3000)}`
).join("\n")}

USER: ${message}
`;

    const aiResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }]
        })
      }
    );

    const data = await aiResponse.json();

    if (!aiResponse.ok) {
      return res.status(aiResponse.status).json({
        error: data.error?.message || "AI request failed."
      });
    }

    const reply =
      data.candidates?.[0]?.content?.parts
        ?.map(part => part.text || "")
        .join("") || "I could not generate a reply.";

    res.json({ reply, searched: Boolean(SEARXNG_URL) });

  } catch (error) {
    res.status(500).json({
      error: "The JYOTIRVANI server encountered an error."
    });
  }
});

app.listen(PORT, () => {
  console.log(`JYOTIRVANI server running on port ${PORT}`);
});
    
