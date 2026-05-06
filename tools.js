import axios from "axios";
import * as cheerio from "cheerio";
import fs from "fs";
import path from "path";
import { exec } from "child_process";
import { promisify } from "util";

const execAsync = promisify(exec);

// ─── 1. scrapeWebsite ────────────────────────────────────────────────────────
export async function scrapeWebsite(url) {
  try {
    const { data: html } = await axios.get(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
      },
      timeout: 30000,
      maxRedirects: 5,
    });

    const $ = cheerio.load(html);

    // Nav links
    const navLinks = [];
    $("nav a, header a").each((_, el) => {
      const t = $(el).text().trim();
      if (t && t.length < 50 && !navLinks.includes(t)) navLinks.push(t);
    });

    // Hero content
    let heroHeadline = $("h1").first().text().trim();
    let heroSubheadline = "";
    let heroCta = "";
    const heroEl = $(
      "[class*=hero], [class*=banner], [class*=jumbotron], main, section"
    ).first();
    if (heroEl.length) {
      heroHeadline = heroEl.find("h1").first().text().trim() || heroHeadline;
      heroSubheadline = heroEl.find("p").first().text().trim();
      heroCta = heroEl
        .find("button, a[class*=btn], a[class*=cta]")
        .first()
        .text()
        .trim();
    }

    // Fonts from Google Fonts links
    const fonts = [];
    $('link[href*="fonts.googleapis.com"]').each((_, el) => {
      const href = $(el).attr("href") || "";
      (href.match(/family=([^&"]+)/g) || []).forEach((f) => {
        const name = decodeURIComponent(
          f.replace("family=", "").split(":")[0].replace(/\+/g, " ")
        );
        if (!fonts.includes(name)) fonts.push(name);
      });
    });

    // Colors from <style> tags
    const styleText = $("style").text();
    const hexMatches = [...styleText.matchAll(/#([0-9a-fA-F]{3,8})\b/g)]
      .map((m) => m[0].toLowerCase())
      .filter((c) => c.length >= 4);
    const uniqueColors = [...new Set(hexMatches)].slice(0, 12);

    // CSS variable-based color detection
    const primaryMatch = styleText.match(
      /--(?:primary|brand|main)[^:]*:\s*(#[0-9a-fA-F]{3,8})/i
    );
    const accentMatch = styleText.match(
      /--(?:accent|secondary|cta|highlight)[^:]*:\s*(#[0-9a-fA-F]{3,8})/i
    );

    // Footer
    const footerLinks = [];
    let copyright = "";
    $("footer a").each((_, el) => {
      const t = $(el).text().trim();
      if (t && t.length < 60 && !footerLinks.includes(t)) footerLinks.push(t);
    });
    $("footer")
      .text()
      .replace(/\s+/g, " ")
      .match(/©.{0,120}/)
      ?.forEach((m) => {
        copyright = m.trim();
      });

    return JSON.stringify(
      {
        url,
        title: $("title").text().trim(),
        metaDescription:
          $('meta[name="description"]').attr("content") || "",
        nav: navLinks.slice(0, 10),
        hero: {
          headline: heroHeadline.slice(0, 200),
          subheadline: heroSubheadline.slice(0, 300),
          cta: heroCta.slice(0, 80),
        },
        colors: {
          found: uniqueColors,
          primary: primaryMatch?.[1] || uniqueColors[0] || "#333333",
          accent: accentMatch?.[1] || uniqueColors[1] || "#4CAF50",
          background: "#ffffff",
        },
        fonts: fonts.length ? fonts : ["Inter", "sans-serif"],
        footer: { links: footerLinks.slice(0, 20), copyright },
      },
      null,
      2
    );
  } catch (err) {
    return JSON.stringify({ error: err.message, url });
  }
}

// ─── 2. writeFile ─────────────────────────────────────────────────────────────
export async function writeFile(toolArgs) {
  try {
    let filename, content;
    try {
      ({ filename, content } = JSON.parse(toolArgs));
    } catch {
      // Fallback: first line = filename, rest = content
      const nl = toolArgs.indexOf("\n");
      if (nl === -1)
        return "Error: tool_args must be JSON {filename, content}";
      filename = toolArgs.slice(0, nl).trim();
      content = toolArgs.slice(nl + 1);
    }

    if (!filename || !content)
      return "Error: Both 'filename' and 'content' are required.";

    const dir = path.dirname(filename);
    if (dir && dir !== ".") fs.mkdirSync(dir, { recursive: true });

    fs.writeFileSync(filename, content, "utf8");
    return `✅ File written: ${filename} (${content.length} bytes)`;
  } catch (err) {
    return `Error writing file: ${err.message}`;
  }
}

// ─── 3. readFile ──────────────────────────────────────────────────────────────
export async function readFile(filename) {
  try {
    if (!fs.existsSync(filename))
      return `Error: File not found: ${filename}`;
    const content = fs.readFileSync(filename, "utf8");
    const MAX = 4000;
    return content.length > MAX
      ? content.slice(0, MAX) +
          `\n\n... [truncated — total: ${content.length} chars]`
      : content;
  } catch (err) {
    return `Error reading file: ${err.message}`;
  }
}

// ─── 4. openInBrowser ────────────────────────────────────────────────────────
export async function openInBrowser(filename) {
  try {
    const abs = path.resolve(filename);
    if (!fs.existsSync(abs)) return `Error: File not found: ${abs}`;
    const cmd =
      process.platform === "win32"
        ? `start "" "${abs}"`
        : process.platform === "darwin"
        ? `open "${abs}"`
        : `xdg-open "${abs}"`;
    await execAsync(cmd);
    return `✅ Opened in browser: ${abs}`;
  } catch (err) {
    return `Error opening browser: ${err.message}`;
  }
}
