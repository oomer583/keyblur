#!/usr/bin/env node
'use strict';
// keyblur MCP server (stdio, local only): lets an AI agent get a screenshot with its secrets hidden, never the raw image.
const fs = require('fs');
const path = require('path');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const { createOcr } = require('./ocr');
const { redactForAgent } = require('./agent');

const EXT = /\.(png|jpe?g|webp|bmp|gif)$/i, MAX_BYTES = 25 * 1024 * 1024;
let ocrP = null; const ocr = () => (ocrP = ocrP || createOcr());

const server = new McpServer({ name: 'keyblur', version: require('../package.json').version });
server.registerTool('redact_image', {
  title: 'Redact secrets in an image',
  description:
    'Hides API keys, tokens, passwords and database URLs in a screenshot (local OCR, nothing is uploaded) and returns the redacted PNG. ' +
    'Use this BEFORE looking at a screenshot that may contain secrets. The raw image is never returned. ' +
    'If the result status is "needs_user_review", the image was too blurry or small to trust: no image is returned. ' +
    'Ask the user to check the screenshot, and call again with user_confirmed=true ONLY after the user agreed.',
  inputSchema: {
    path: z.string().describe('Absolute path of a png, jpg, webp, bmp or gif file on this computer'),
    user_confirmed: z.boolean().optional().describe('Set to true only after the user agreed to use an image that keyblur could not read reliably'),
  },
}, async ({ path: p, user_confirmed }) => {
  const fail = (m) => ({ isError: true, content: [{ type: 'text', text: JSON.stringify({ status: 'error', message: m }) }] });
  try {
    if (!path.isAbsolute(p) || !EXT.test(p)) return fail('path must be an absolute path to a png, jpg, webp, bmp or gif file');
    const st = fs.statSync(p); if (!st.isFile() || st.size > MAX_BYTES) return fail('not a file, or larger than 25 MB');
    const r = await redactForAgent(fs.readFileSync(p), { ocr: await ocr(), userConfirmed: !!user_confirmed });
    const { image, ...meta } = r;
    const content = [{ type: 'text', text: JSON.stringify(meta) }];
    if (image) content.push({ type: 'image', data: image.toString('base64'), mimeType: 'image/png' });
    return { content };
  } catch (e) { return fail('could not process the image: ' + e.message); } // never echo file contents
});

(async () => {
  await server.connect(new StdioServerTransport());
  process.on('SIGINT', async () => { if (ocrP) await (await ocrP).close(); process.exit(0); });
})();
