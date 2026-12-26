# Twiggy Genie — AI Food Ordering Agent & MCP Server

Twiggy Genie exposes a full-stack food delivery commerce platform (120 restaurants, 3,000 dishes across 6 Indian cities) via a **remote Streamable HTTP MCP server (`/mcp`)** and a **streaming web agent (Genie)** with server-enforced safety guardrails.

## Live Deployment

- **Genie Web App (Frontend):** https://frontend-xi-sepia-98.vercel.app/
- **Commerce API (Backend):** `https://twiggy-genie-8153.onrender.com/`
- **Remote MCP Endpoint:** `https://twiggy-genie-8153.onrender.com/mcp`
- **Health Check:** `https://twiggy-genie-8153.onrender.com/health`

*(Note: Free Render instances may take ~30–50s to wake up on the first cold request.)*

---

## Quick Start: Getting a Test Token & Connecting an MCP Client

### 1. Get a Bearer Token (`POST /api/eval/token`)

```bash
curl -X POST https://twiggy-genie-8153.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'