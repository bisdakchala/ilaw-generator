const DAILY_LIMIT = 2;

export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "https://bisdakchala.github.io",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };

    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (request.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: cors });

    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const dayKey = new Date().toISOString().slice(0, 10);
    const quotaKey = `quota:${ip}:${dayKey}`;

    const used = Number((await env.QUOTA_KV.get(quotaKey)) || "0");
    if (used >= DAILY_LIMIT) {
      return new Response(
        JSON.stringify({ error: "Daily limit of 2 generations reached.", remaining: 0, limit: DAILY_LIMIT }),
        { status: 429, headers: { ...cors, "Content-Type": "application/json" } }
      );
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON" }), { status: 400, headers: cors });
    }

    const topic = String(body.topic || "").trim().slice(0, 300);
    const docType = body.docType === "activity" ? "activity" : "dlp";
    const mode = body.mode === "generic" ? "generic" : "speed";

    if (!topic) {
      return new Response(JSON.stringify({ error: "Topic is required" }), { status: 400, headers: cors });
    }

    const model = mode === "speed" ? "gemini-2.5-flash-lite" : "gemini-2.5-flash";
    const systemPrompt = docType === "dlp"
      ? "You are a DepEd Philippines curriculum writer. Return plain text for an ILAW Daily Lesson Plan with sections: I – INTRODUCTION, L – LESSON PROPER / LEARNING ACTIVITIES, A – ASSESSMENT (5 items), W – WRAP-UP / ASSIGNMENT. End with a line '---TEACHER---' followed by a short scoring guide and time allocation."
      : "You are a DepEd Philippines teacher. Return plain text for a printable Activity Sheet with: Student info line, Part A (5-item concept check), Part B (application task), Part C (reflection). End with a line '---TEACHER---' followed by the Answer Key and brief rubric.";

    const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`;

    const aiRes = await fetch(apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: `Competency/Topic: ${topic}` }] }],
        generationConfig: { maxOutputTokens: 1600, temperature: 0.6 },
      }),
    });

    if (!aiRes.ok) {
      return new Response(JSON.stringify({ error: "Upstream AI error" }), { status: 502, headers: cors });
    }

    const data = await aiRes.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || "No output returned.";
    const [mainText, teacherText = ""] = raw.split("---TEACHER---");

    const nextUsed = used + 1;
    await env.QUOTA_KV.put(quotaKey, String(nextUsed), { expirationTtl: 60 * 60 * 36 });

    return new Response(
      JSON.stringify({
        mainText: mainText.trim(),
        teacherText: teacherText.trim(),
        used: nextUsed,
        remaining: Math.max(0, DAILY_LIMIT - nextUsed),
        limit: DAILY_LIMIT,
      }),
      { headers: { ...cors, "Content-Type": "application/json" } }
    );
  },
};
