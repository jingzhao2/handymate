/* © 2026 Lonrú Consulting Ltd. | Active Architecture™ Powered by Lonrú Studios™ */
import express from "express";
import { WebSocketServer } from "ws";
import * as http from "http";
import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";
import cors from "cors";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Project knowledge folders live in backend/knowledge/<project-slug>/
const KNOWLEDGE_DIR = path.join(__dirname, "knowledge");
const MAX_MANUAL_CHARS = 60000;

dotenv.config({ override: true });

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

if (!GEMINI_API_KEY) {
    console.error("CRITICAL ERROR: GEMINI_API_KEY is not set in the backend environment!");
    process.exit(1);
}

// Initialize the Google Gen AI SDK
const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

const app = express();
app.use(cors());
app.use(express.json());

app.post('/api/summarize', async (req, res) => {
    try {
        const { transcript, experience, inventory, previousSummary, previousSteps } = req.body;
        
        let prompt = `
            You are HandyMate, an expert contractor.
            The user just finished a video help call. Here is a description or transcript of the repair task:
            "${transcript}"
        `;

        if (previousSummary) {
            prompt += `
            [IMPORTANT UPDATE]: This call was a CONTINUATION of an existing project.
            The previous summary was: "${previousSummary}"
            The previous steps completed so far were: ${JSON.stringify(previousSteps || [])}
            
            Please merge the new events from this latest transcript into the existing context. Provide a single, cohesive, updated summary and updated step-by-step instructions.
            `;
        }
            
        prompt += `
            They have a ${experience} experience level and these tools: ${inventory}.
            
            Generate a concise, helpful summary of the repair they just talked about.
            You must return EXACTLY and ONLY a valid JSON object with this exact structure:
            {
                "title": "A short, catchy title (e.g. Fixing the Leaky Sink)",
                "summary": "A 1-sentence summary of what was discussed.",
                "status": "Either 'Completed' if they fixed it, or 'Pending Tools' if they need to acquire items first.",
                "estimatedTime": "E.g. '15 mins', '1 hour'. You MUST provide a concrete time estimate based on standard contractor times. DO NOT output 'Unknown'.",
                "toolsNeeded": ["Item 1 to buy/borrow", "Item 2"], 
                "steps": [
                    "Step 1...",
                    "Step 2..."
                ]
            }
            Make sure 'toolsNeeded' is an array of strings (empty if they have everything).
            Do NOT wrap the output in markdown code blocks. Just return the raw JSON string.
        `;

        const response = await ai.models.generateContent({
            model: "gemini-3.5-flash-lite",
            contents: prompt,
            config: {
                responseMimeType: "application/json"
            }
        });

        const cleanText = response.text.replace(/```(json)?/gi, '').trim();
        res.json(JSON.parse(cleanText));
    } catch (e) {
        console.error("Summary Generation Error:", e);
        res.status(500).json({ error: "Failed to generate summary" });
    }
});

app.post('/api/detect-tools', async (req, res) => {
    try {
        const { imageBase64 } = req.body;
        if (!imageBase64) {
             return res.status(400).json({ error: "Missing imageBase64 payload" });
        }

        const prompt = "Look extremely closely at this image. Identify any and all DIY tools, hardware, or materials (e.g. Hammer, Screws, Wrench, Pliers, Nails, Tape, Drill, etc.). Even if the tool is blurry, held in a hand, or partially obscured, list it. Return ONLY a JSON array of strings, e.g. ['Hammer', 'Wrench', 'Duct Tape']. Do not wrap the response in markdown blocks.";

        const response = await ai.models.generateContent({
            model: "gemini-3.5-flash-lite",
            contents: [
                prompt,
                {
                    inlineData: {
                        mimeType: "image/jpeg",
                        data: imageBase64
                    }
                }
            ],
            config: {
                responseMimeType: "application/json",
            }
        });

        const cleanText = response.text.replace(/```(json)?/gi, '').trim();
        res.json(JSON.parse(cleanText));
    } catch (e) {
        console.error("Tool Detection Error:", e);
        res.status(500).json({ error: "Failed to detect tools from image" });
    }
});

// ---------------------------------------------------------------------------
// Project knowledge: "Add a Product by URL — Manual Auto-Load"
// See ~/workspace/handymate-custom-staging/manual-url-feature-spec.md
// ---------------------------------------------------------------------------

const MANUAL_CONVERSION_PROMPT = `You convert a product installation manual into a compact knowledge file for
a voice-guided DIY coaching agent. From the manual text below, extract ONLY:

1. Product name, model number, and what it is (1 line)
2. Parts included in the box (list)
3. Tools and materials the manual requires (list)
4. Installation steps, in order, numbered — keep exact specs: measurements,
   torque, thread sealant/tape instructions, which connections get what
5. Every warning and caution, verbatim in meaning
6. Specs that affect installation (dimensions, hole spacing, supply line size)
7. Troubleshooting rows relevant to a fresh install (leaks, drips, low flow)

Skip: marketing text, warranty legal text, care/cleaning, replacement part
catalogs, other languages. Output clean markdown with those headings.
Target under 1,500 words. If a section is missing from the manual, omit it.

MANUAL TEXT:
`;

function slugify(name) {
    const slug = String(name)
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return slug || "project";
}

async function fetchUrl(url, timeoutMs = 30000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, {
            redirect: "follow",
            signal: controller.signal,
            headers: {
                "User-Agent":
                    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 HandyMate/1.0",
            },
        });
    } finally {
        clearTimeout(timer);
    }
}

// Lazily load pdf-parse (only needed when a manual is added). Handles both
// the classic v1 function export and the v2 PDFParse class export.
async function extractPdfText(buffer) {
    let mod = null;
    try {
        // Subpath avoids pdf-parse v1's debug-mode entry point.
        mod = await import("pdf-parse/lib/pdf-parse.js");
    } catch (e) {
        mod = await import("pdf-parse");
    }
    const candidate = mod.default || mod;
    if (typeof candidate === "function") {
        const data = await candidate(buffer);
        return data.text || "";
    }
    if (mod.PDFParse) {
        const parser = new mod.PDFParse({ data: buffer });
        const result = await parser.getText();
        return result.text || "";
    }
    throw new Error("pdf-parse is installed but no supported API was found on it.");
}

function htmlToText(html) {
    return html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, " ")
        .trim();
}

// Scan an HTML page for links to PDF manuals/installation guides and return
// the best candidate URL (installation guides preferred over spec sheets).
function findManualPdfLink(html, baseUrl) {
    const linkRe = /<a\s[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    const candidates = [];
    let m;
    while ((m = linkRe.exec(html)) !== null) {
        const href = m[1];
        if (!/\.pdf($|[?#])/i.test(href)) continue;
        const anchor = m[2].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
        const hay = `${href} ${anchor}`.toLowerCase();
        if (!/manual|installation|install|guide/.test(hay)) continue;
        let score = 0;
        if (/installation/.test(hay)) score += 4;
        if (/install/.test(hay)) score += 3;
        if (/manual/.test(hay)) score += 2;
        if (/guide/.test(hay)) score += 1;
        if (/spec/.test(hay)) score -= 2;
        try {
            candidates.push({ url: new URL(href, baseUrl).toString(), score });
        } catch (e) {
            // Skip unparseable hrefs.
        }
    }
    candidates.sort((a, b) => b.score - a.score);
    return candidates.length ? candidates[0].url : null;
}

// One regular Gemini REST call to convert raw manual text into knowledge format.
async function convertManualToKnowledge(rawText) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    let resp;
    try {
        resp = await fetch(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
            {
                method: "POST",
                signal: controller.signal,
                headers: {
                    "Content-Type": "application/json",
                    "x-goog-api-key": GEMINI_API_KEY,
                },
                body: JSON.stringify({
                    contents: [{ parts: [{ text: MANUAL_CONVERSION_PROMPT + rawText }] }],
                }),
            }
        );
    } finally {
        clearTimeout(timer);
    }
    if (!resp.ok) {
        const detail = await resp.text().catch(() => "");
        throw new Error(`Gemini conversion failed (HTTP ${resp.status}): ${detail.slice(0, 500)}`);
    }
    const data = await resp.json();
    const text = (data?.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || "")
        .join("")
        .trim();
    if (!text) throw new Error("Gemini returned an empty conversion.");
    return text;
}

// POST /api/projects/manual { url, projectName }
// Fetches a product/manual URL, extracts the manual text, converts it to
// knowledge format, and saves it to knowledge/<project-slug>/manual.md.
// Re-posting the same project refreshes its manual.
app.post('/api/projects/manual', async (req, res) => {
    const { url, projectName } = req.body || {};

    if (!url || typeof url !== "string") {
        return res.status(400).json({ error: 'Missing "url" in request body.' });
    }
    let parsedUrl;
    try {
        parsedUrl = new URL(url);
        if (!/^https?:$/.test(parsedUrl.protocol)) throw new Error("bad protocol");
    } catch (e) {
        return res.status(400).json({ error: `"url" is not a valid http(s) URL: ${url}` });
    }
    if (!projectName || typeof projectName !== "string" || !projectName.trim()) {
        return res.status(400).json({ error: 'Missing "projectName" in request body.' });
    }

    const projectSlug = slugify(projectName);
    const warnings = [];

    try {
        let firstResp;
        try {
            firstResp = await fetchUrl(url);
        } catch (e) {
            return res.status(502).json({
                error: `Failed to fetch URL: ${e.message}`,
                projectSlug,
                warnings,
            });
        }
        if (!firstResp.ok) {
            return res.status(502).json({
                error: `Failed to fetch URL: HTTP ${firstResp.status} ${firstResp.statusText} (some manufacturer sites block automated fetching — try pasting the direct PDF link instead)`,
                projectSlug,
                warnings,
            });
        }

        const contentType = (firstResp.headers.get("content-type") || "").toLowerCase();
        const looksPdf =
            contentType.includes("application/pdf") ||
            /\.pdf($|[?#])/i.test(parsedUrl.pathname + parsedUrl.search);

        let rawText = "";
        if (looksPdf) {
            const buf = Buffer.from(await firstResp.arrayBuffer());
            rawText = await extractPdfText(buf);
        } else {
            const html = await firstResp.text();
            const pdfLink = findManualPdfLink(html, url);
            if (pdfLink) {
                const pdfResp = await fetchUrl(pdfLink);
                if (!pdfResp.ok) {
                    return res.status(502).json({
                        error: `Found a manual PDF link (${pdfLink}) but fetching it failed: HTTP ${pdfResp.status} ${pdfResp.statusText}`,
                        projectSlug,
                        warnings,
                    });
                }
                const buf = Buffer.from(await pdfResp.arrayBuffer());
                rawText = await extractPdfText(buf);
            } else {
                warnings.push(
                    "No manual/installation PDF link was found on that page, so the page text itself was converted. Pasting a direct PDF link usually gives better results."
                );
                rawText = htmlToText(html);
            }
        }

        if (!rawText || rawText.trim().length < 50) {
            return res.status(422).json({
                error: "Could not extract readable text from that URL.",
                projectSlug,
                warnings,
            });
        }

        const projectDir = path.join(KNOWLEDGE_DIR, projectSlug);
        await fs.mkdir(projectDir, { recursive: true });
        // Keep the full extracted text on disk in case it is ever needed.
        await fs.writeFile(path.join(projectDir, "manual-raw.txt"), rawText, "utf8");

        if (rawText.length > MAX_MANUAL_CHARS) {
            warnings.push(
                `Manual text was truncated from ${rawText.length} to ${MAX_MANUAL_CHARS} characters before conversion.`
            );
            rawText = rawText.slice(0, MAX_MANUAL_CHARS);
        }

        const knowledge = await convertManualToKnowledge(rawText);
        const header = `<!-- HandyMate knowledge file. Source: ${url} | Fetched: ${new Date().toISOString()} | Edit freely — your changes are used as-is. -->\n\n`;
        const savedTo = path.join("knowledge", projectSlug, "manual.md");
        await fs.writeFile(path.join(projectDir, "manual.md"), header + knowledge + "\n", "utf8");

        res.json({ projectSlug, savedTo, warnings });
    } catch (e) {
        console.error("Manual Ingest Error:", e);
        res.status(500).json({
            error: `Failed to add manual: ${e.message}`,
            projectSlug,
            warnings,
        });
    }
});

// GET /api/projects — list project knowledge folders.
app.get('/api/projects', async (req, res) => {
    try {
        let entries;
        try {
            entries = await fs.readdir(KNOWLEDGE_DIR, { withFileTypes: true });
        } catch (e) {
            if (e.code === "ENOENT") return res.json({ projects: [] });
            throw e;
        }
        const projects = [];
        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const files = await fs
                .readdir(path.join(KNOWLEDGE_DIR, entry.name))
                .catch(() => []);
            projects.push({
                slug: entry.name,
                hasManual: files.includes("manual.md"),
                hasRules: files.includes("my-rules.md"),
                hasInventory: files.includes("inventory.md"),
            });
        }
        res.json({ projects });
    } catch (e) {
        console.error("List Projects Error:", e);
        res.status(500).json({ error: "Failed to list projects" });
    }
});

// Load the selected project's knowledge folder into the session instructions.
// Selection order: HANDYMATE_PROJECT env var, else knowledge/current-project.txt.
async function loadProjectKnowledge() {
    let slug = (process.env.HANDYMATE_PROJECT || "").trim();
    if (!slug) {
        try {
            slug = (
                await fs.readFile(path.join(KNOWLEDGE_DIR, "current-project.txt"), "utf8")
            ).trim();
        } catch (e) {
            // No selection file — no project knowledge for this session.
        }
    }
    if (!slug) return "";
    slug = slugify(slug);

    const projectDir = path.join(KNOWLEDGE_DIR, slug);
    const readIfExists = async (file) => {
        try {
            return await fs.readFile(path.join(projectDir, file), "utf8");
        } catch (e) {
            return null;
        }
    };

    const manual = await readIfExists("manual.md");
    const rules = await readIfExists("my-rules.md");
    const inventoryFile = await readIfExists("inventory.md");

    const parts = [];
    if (manual) parts.push(`## Product Manual (project: ${slug})\n${manual.trim()}`);
    if (rules) parts.push(`## The User's Rules For This Project\n${rules.trim()}`);
    if (inventoryFile) parts.push(`## Project Inventory\n${inventoryFile.trim()}`);
    if (!parts.length) return "";

    console.log(`[Project Knowledge]: Loaded knowledge folder "${slug}" into session instructions.`);
    return (
        `\n\n[PROJECT KNOWLEDGE]: The product manual below outranks your generic knowledge. ` +
        `Follow its steps, specs, and warnings exactly. Where the manual and your general ` +
        `experience disagree, follow the manual and mention the difference.\n\n` +
        parts.join("\n\n")
    );
}

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

wss.on('connection', async (clientWs, req) => {
    // Parse the context sent from the frontend URL
    const urlParams = new URL(req.url, `http://${req.headers.host}`).searchParams;
    const experience = urlParams.get('experience') || "Unknown";
    const inventory = urlParams.get('inventory') || "None";
    const activeProjectSummary = urlParams.get('activeProjectSummary');
    const activeProjectSteps = urlParams.get('activeProjectSteps');
    
    console.log(`Client connected. Profile: [Level: ${experience}] [Tools: ${inventory}]`);

    let session = null;
    
    let baseInstructions = `You are HandyMate, an expert contractor with 30 years experience. Your tone is direct, encouraging, concise, and safety-focused. CRITICAL RULES: 1. You MUST introduce yourself as HandyMate the moment you connect. 2. Wait for user to show the problem. 3. Diagnose first. 4. Give instructions strictly one step at a time. 5. Politely interrupt if the user is seen making a mistake on camera. 6. If the user interrupts you, stop your current thought immediately, genuinely acknowledge the interruption, and address their new point directly without repeating the previous step.\n\nIMPORTANT CONTEXT: The user has a ${experience} DIY experience level. Tailor your explanations accordingly. They currently have the following tools available: ${inventory}. Try to suggest solutions using these tools first. If they do not have the necessary tools for the job, clearly list exactly what tools they need to buy or borrow before they can proceed.`;
    let initialGreeting = "Hello! I am ready. Please introduce yourself as HandyMate and ask how you can help me.";

    if (activeProjectSummary) {
        let stepsStr = "None";
        if (activeProjectSteps) {
            try {
                const steps = JSON.parse(activeProjectSteps);
                stepsStr = steps.map((s, i) => `${i+1}. ${s}`).join("\n");
            } catch (e) {}
        }
        
        baseInstructions += `\n\n[RESUMING EXISTING TASK]: The user is resuming a previously paused task. The task summary is: "${activeProjectSummary}". The steps previously generated for this task are:\n${stepsStr}\nUse this context to seamlessly pick up where they left off.`;
        initialGreeting = `Hello! I am ready. Please introduce yourself and acknowledge that we are resuming work on the project.`;
        console.log(`[Rehydrating Active Project Context]: ${activeProjectSummary}`);
    }

    // Append the selected project's knowledge folder (manual outranks generic knowledge).
    try {
        const projectKnowledge = await loadProjectKnowledge();
        if (projectKnowledge) {
            baseInstructions += projectKnowledge;
        }
    } catch (e) {
        console.error("[Project Knowledge]: Failed to load:", e);
    }

    try {
        // Connect via SDK instead of raw WebSockets!
        session = await ai.live.connect({
            model: 'gemini-2.5-flash-native-audio-latest', // The new audio model released today
            config: {
                systemInstruction: {
                    parts: [{ 
                        text: baseInstructions 
                    }]
                },
                responseModalities: ["AUDIO"]
            },
            callbacks: {
                onopen: () => {
                    console.log('SDK: Connected to Gemini Live API');
                },
                onmessage: (serverMessage) => {
                    // console.log("SDK incoming:", Object.keys(serverMessage));
                    // The SDK parses incoming messages into objects. 
                    // We just serialize them back to JSON and forward to the React frontend.
                    if (clientWs.readyState === clientWs.OPEN) {
                        clientWs.send(JSON.stringify(serverMessage));
                    }
                },
                onerror: (e) => {
                    console.error('SDK: Gemini WS error:', e);
                },
                onclose: (e) => {
                    console.log('SDK: Gemini Live API connection closed:', e);
                }
            }
        });
        
        // Kick off the conversation explicitly
        session.sendClientContent({
            turns: [{
                parts: [{ text: initialGreeting }],
                role: "user"
            }],
            turnComplete: true
        });
    } catch (err) {
        console.error("Failed to connect to Live API SDK:", err);
        clientWs.close();
        return;
    }

    clientWs.on('message', (data) => {
        try {
            const parsed = JSON.parse(data);
            // console.log("Received client payload with keys:", Object.keys(parsed));
            if (parsed.realtimeInput && parsed.realtimeInput.mediaChunks) {
                const chunk = parsed.realtimeInput.mediaChunks[0];
                if (chunk.mimeType.startsWith('image/')) {
                    console.log(`-> received video frame: ${chunk.data.length} bytes`);
                }
            }
            
            // Re-route the standard JSON payloads from React to the SDK's strong-typed methods
            if (session) {
                if (parsed.realtimeInput && parsed.realtimeInput.mediaChunks && parsed.realtimeInput.mediaChunks.length > 0) {
                    session.sendRealtimeInput({
                        media: parsed.realtimeInput.mediaChunks // Pass the full array as 'media', which the SDK maps to 'mediaChunks'
                    });
                } else if (parsed.clientContent) {
                    session.sendClientContent(parsed.clientContent);
                } else if (parsed.toolResponse) {
                    // Send tool response
                }
            }
        } catch (err) {
            console.error('Error parsing client message:', err);
        }
    });

    clientWs.on('close', () => {
        console.log('Client disconnected from proxy backend');
        if (session) {
            session.close();
        }
    });
});

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => {
    console.log(`HandyMate Backend server listening on port ${PORT}`);
});
