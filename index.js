import "dotenv/config";
import readline from "readline";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { system_prompt } from "./prompt.js";
import { scrapeWebsite, writeFile, readFile, openInBrowser } from "./tools.js";

// ─── Validate API Key ─────────────────────────────────────────────────────────
if (!process.env.GEMINI_API_KEY) {
  console.error("\n❌  GEMINI_API_KEY is not set in your .env file.\n");
  process.exit(1);
}

// ─── Gemini Client ────────────────────────────────────────────────────────────
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const model = genAI.getGenerativeModel({
  model: "gemini-3.1-flash-lite-preview",
  generationConfig: { maxOutputTokens: 8192, temperature: 0.2 },
});

// ─── Colour helpers ───────────────────────────────────────────────────────────
const C = {
  reset: "\x1b[0m", bold: "\x1b[1m", dim: "\x1b[2m",
  cyan: "\x1b[36m", green: "\x1b[32m", yellow: "\x1b[33m",
  blue: "\x1b[34m", magenta: "\x1b[35m", red: "\x1b[31m",
};

function banner() {
  console.log(`
${C.cyan}${C.bold}╔══════════════════════════════════════════════╗
║       🤖  Scaler Clone Agent  v2.0           ║
║   Powered by Google Gemini 2.0 Flash         ║
╚══════════════════════════════════════════════╝${C.reset}
`);
}

function logStep(parsed) {
  const icons = {
    START:   `${C.cyan}🚀 START  ${C.reset}`,
    THINK:   `${C.yellow}🧠 THINK  ${C.reset}`,
    TOOL:    `${C.magenta}🔧 TOOL   ${C.reset}`,
    OBSERVE: `${C.blue}👁  OBSERVE${C.reset}`,
    OUTPUT:  `${C.green}✅ OUTPUT ${C.reset}`,
  };
  console.log(`\n${icons[parsed.step] ?? `❓ ${parsed.step}`} ${C.bold}[${parsed.step}]${C.reset}`);
  if (parsed.content)   console.log(`${C.dim}  → ${parsed.content.slice(0, 300)}${C.reset}`);
  if (parsed.tool_name) console.log(`${C.magenta}  ⚙  Tool: ${parsed.tool_name}${C.reset}`);
  if (parsed.tool_args) {
    const preview = parsed.tool_args.length > 200
      ? parsed.tool_args.slice(0, 200) + "..."
      : parsed.tool_args;
    console.log(`${C.dim}  $ ${preview}${C.reset}`);
  }
}

// ─── Tool dispatcher ──────────────────────────────────────────────────────────
async function dispatchTool(toolName, toolArgs) {
  switch (toolName) {
    case "scrapeWebsite":  return await scrapeWebsite(toolArgs);
    case "writeFile":      return await writeFile(toolArgs);
    case "readFile":       return await readFile(toolArgs);
    case "openInBrowser":  return await openInBrowser(toolArgs);
    default: return `Unknown tool: "${toolName}". Available: scrapeWebsite, writeFile, readFile, openInBrowser`;
  }
}

// ─── Strip markdown fences & parse JSON ───────────────────────────────────────
function parseResponse(text) {
  return JSON.parse(
    text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim()
  );
}

// ─── Call Gemini with full message history ────────────────────────────────────
async function callGemini(messages) {
  const history = messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
  const lastMsg = history.pop();
  const chat = model.startChat({ history });
  const result = await chat.sendMessage(lastMsg.parts[0].text);
  return result.response.text();
}

// ─── Readline prompt helper ───────────────────────────────────────────────────
function prompt(rl, q) {
  return new Promise((res) => rl.question(q, res));
}

// ─── Main Agent Loop ──────────────────────────────────────────────────────────
async function main() {
  banner();

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  const defaultTask =
    "Clone the Scaler Academy website (scaler.com). Scrape the actual HTML and CSS " +
    "to extract real colors, fonts, layout, and content. Then generate a working " +
    "index.html file (with embedded CSS and JS) inside a folder called scaler_clone/ " +
    "that visually clones the Header, Hero Section, and Footer of the site.";

  console.log(`${C.dim}Default task:${C.reset} ${defaultTask}\n`);
  const userInput = await prompt(rl, `${C.cyan}${C.bold}Enter your task (or press Enter for default):${C.reset} `);
  const task = userInput.trim() || defaultTask;

  console.log(`\n${C.green}${C.bold}▶ Starting agent:${C.reset} ${task}\n`);
  console.log(`${C.dim}${"─".repeat(60)}${C.reset}\n`);

  // Bootstrap: inject system prompt as user/model pair
  const messages = [
    { role: "user",      content: system_prompt },
    { role: "assistant", content: JSON.stringify({ step: "START", content: "Understood. I am the Web Cloning Agent. Ready." }) },
    { role: "user",      content: task },
  ];

  let stepCount = 0;

  while (true) {
    stepCount++;
    process.stdout.write(`${C.dim}[Step ${stepCount}] Calling Gemini...${C.reset}\r`);

    let rawResponse;
    try {
      rawResponse = await callGemini(messages);
    } catch (err) {
      console.error(`\n${C.red}❌ Gemini API error:${C.reset}`, err.message);
      break;
    }

    messages.push({ role: "assistant", content: rawResponse });

    let parsed;
    try {
      parsed = parseResponse(rawResponse);
    } catch (err) {
      console.error(`\n${C.red}❌ JSON parse error:${C.reset}`, err.message);
      console.error(`${C.dim}Raw:${C.reset}`, rawResponse.slice(0, 400));
      messages.push({
        role: "user",
        content: "Your last response was not valid JSON. Please respond with a single valid JSON object.",
      });
      continue;
    }

    logStep(parsed);

    if (parsed.step === "START" || parsed.step === "THINK") {
      messages.push({ role: "user", content: "Continue." });

    } else if (parsed.step === "TOOL") {
      const { tool_name: toolName, tool_args: toolArgs } = parsed;
      console.log(`\n${C.magenta}  ⚙  Running tool: ${toolName}${C.reset}`);

      let output;
      try {
        output = await dispatchTool(toolName, toolArgs ?? "");
      } catch (err) {
        output = `Tool execution error: ${err.message}`;
      }

      // Truncate very long tool outputs
      if (output.length > 6000) output = output.slice(0, 6000) + "\n... [truncated]";

      const observeMsg = JSON.stringify({ step: "OBSERVE", content: output });
      console.log(`\n${C.blue}👁  OBSERVE${C.reset} ${C.bold}[OBSERVE]${C.reset}`);
      console.log(`${C.dim}  → ${output.slice(0, 300)}${output.length > 300 ? "..." : ""}${C.reset}`);

      messages.push({ role: "user", content: observeMsg });

    } else if (parsed.step === "OBSERVE") {
      // Model accidentally emitted OBSERVE — just continue
      messages.push({ role: "user", content: "Continue." });

    } else if (parsed.step === "OUTPUT") {
      console.log(`\n${C.green}${C.bold}${"═".repeat(50)}${C.reset}`);
      console.log(`${C.green}${C.bold}  ✅ AGENT COMPLETE${C.reset}`);
      console.log(`${C.green}${C.bold}${"═".repeat(50)}${C.reset}\n`);
      break;

    } else {
      console.warn(`${C.yellow}  ⚠ Unknown step "${parsed.step}" — nudging model.${C.reset}`);
      messages.push({
        role: "user",
        content: `Unknown step "${parsed.step}". Continue with START, THINK, TOOL, or OUTPUT.`,
      });
    }
  }

  rl.close();
  console.log(`${C.dim}Total steps: ${stepCount}${C.reset}\n`);
}

main().catch((err) => {
  console.error("\n❌ Fatal error:", err);
  process.exit(1);
});
