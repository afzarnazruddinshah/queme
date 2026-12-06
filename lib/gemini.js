export async function parseMessageWithAI(userText) {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    console.error('[Gemini] GEMINI_API_KEY is missing from process.env');
    return cleanFallback(userText);
  }

  // Use the standard v1beta endpoint with both query param and header
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-latest:generateContent?key=${apiKey}`;


  const promptText = `Extract the patient's name from this WhatsApp message for a clinic queue token booking.
Respond ONLY with a valid JSON object in this exact format:
{"action": "CREATE_TOKEN" | "REQUEST_NAME", "name": string | null}

Rules:
1. ALLOW ONLY TWO CASES for "CREATE_TOKEN":
   - Case A (Name only): The message contains ONLY a plausible human name (1 to 4 words, letters/spaces/initials like "Rahul", "Priya Sharma", "S. Karthik").
   - Case B (Booking request + Name): A short message explicitly asking for a token/appointment for a specific person (e.g., "I need token for Rahul", "please get me a token for Rahul", "book for Priya", "token for Rohit").
   - In both cases, return action "CREATE_TOKEN" and set "name" to ONLY the person's clean name. Never include words like "token", "for", "please", "book", "generate", "need", "get me".

2. REJECT EVERYTHING ELSE as "REQUEST_NAME" with "name": null:
   - Greetings in any language (e.g., "hi", "hello", "hey", "vanakam", "namaste", "good morning", "gm").
   - Gibberish, random characters, or keyboard mashing (e.g., "whshsh", "sjsje", "asdfg", "test", "ok", "123").
   - WhatsApp forwards, long messages, stories, quotes, news, links, or promotional text—even if they mention a person's name inside the text.
   - Questions, complaints, or booking requests without a person's name (e.g., "how are you", "can I get a token", "is doctor available", "what is the timing").
   - When in doubt, ALWAYS return {"action": "REQUEST_NAME", "name": null}.

Examples:
- "Rahul" -> {"action": "CREATE_TOKEN", "name": "Rahul"}
- "I need token for Rahul" -> {"action": "CREATE_TOKEN", "name": "Rahul"}
- "please get me a token for Rahul" -> {"action": "CREATE_TOKEN", "name": "Rahul"}
- "vanakam" -> {"action": "REQUEST_NAME", "name": null}
- "whshsh" -> {"action": "REQUEST_NAME", "name": null}
- "sjsje" -> {"action": "REQUEST_NAME", "name": null}
- "Good morning! Forward this to 10 friends..." -> {"action": "REQUEST_NAME", "name": null}

Message: "${userText}"`;

  const payload = {
    contents: [
      {
        parts: [{ text: promptText }],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.0,
    },
  };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errBody = await res.text();
      console.error(`[Gemini HTTP Error] Status ${res.status}:`, errBody);
      return cleanFallback(userText);
    }

    const data = await res.json();
    const candidateText = data?.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!candidateText) {
      console.error('[Gemini Empty Response]:', JSON.stringify(data));
      return cleanFallback(userText);
    }

    const parsed = JSON.parse(candidateText.trim());
    console.log('[Gemini Parsed Output]:', parsed);

    return {
      action: parsed.action === 'CREATE_TOKEN' ? 'CREATE_TOKEN' : 'REQUEST_NAME',
      name: parsed.name ? String(parsed.name).trim() : null,
    };
  } catch (err) {
    console.error('[Gemini Exception]:', err.message);
    return cleanFallback(userText);
  }
}

// Deterministic fallback regex so even without Gemini, it NEVER takes "generate token for" as the name
function cleanFallback(text) {
  const raw = text.trim();
  const lower = raw.toLowerCase();

  // 1. Detect pure greetings/questions
  const greetingWords = ['hi', 'hello', 'hey', 'good morning', 'good evening', 'help', 'status', 'test'];
  if (greetingWords.includes(lower) || lower.length < 2) {
    return { action: 'REQUEST_NAME', name: null };
  }

  // 2. Aggressively strip booking commands (e.g., "generate token for rahul", "book a slot for rohit")
  let cleanName = raw.replace(
    /^(hi|hello|hey)?[,\s]*(please\s+)?(can\s+you\s+)?(generate|get|book|give|create|add)?(\s+(a|me)?\s+token)?(\s+(a|the)?\s+slot)?(\s+for)?\s+/i,
    ''
  ).trim();

  // Also strip "my name is X" or "I am X"
  cleanName = cleanName.replace(/^(my\s+name\s+is|i\s+am|this\s+is)\s+/i, '').trim();

  // If after stripping nothing is left or it's just "token"
  if (!cleanName || cleanName.toLowerCase() === 'token' || greetingWords.includes(cleanName.toLowerCase())) {
    return { action: 'REQUEST_NAME', name: null };
  }

  return { action: 'CREATE_TOKEN', name: cleanName };
}
