# Deploying TGZ Lifestyle Backend to Vercel

This backend is designed with native Node.js (zero heavy dependencies) and includes a dedicated serverless entrypoint for Vercel at `backend/api/index.js`.

---

## Method 1: Deploy via GitHub (Recommended)

1. **Push your project to GitHub**:
   Ensure the `backend` folder is included in your repository.

2. **Open [Vercel Dashboard](https://vercel.com/new)**:
   - Click **Add New...** -> **Project**.
   - Select your GitHub repository.

3. **Configure the Project**:
   - **Framework Preset**: Select **Other**.
   - **Root Directory**: Click *Edit* and select **`backend`** (Important!).
   - **Node.js Version**: Ensure **22.x** is selected in *Settings > General*.

4. **Add Environment Variables**:
   In the **Environment Variables** section on Vercel, add:
   | Variable | Recommended / Default Value | Description |
   | :--- | :--- | :--- |
   | `MINECRAFT_SERVER_HOST` | `node2.vyroxsmp.online` | TGZ SMP Server IP |
   | `MINECRAFT_SERVER_PORT` | `10010` | TGZ SMP Server Port |
   | `MINECRAFT_BEDROCK_PORT` | `10011` | TGZ SMP Bedrock Port |
   | `MINECRAFT_PLUGIN_API_KEY` | `tgz_plugin_sec_99a8b7c6d5e4f3a2` | Key for Minecraft plugin telemetry |
   | `DISCORD_INVITE_URL` | `https://discord.gg/J5P89mxXbc` | TGZ Discord link |

   **Persistent Database Storage on Vercel (Critical for preventing data disappearing across cold starts)**:
   Because Vercel serverless functions have ephemeral `/tmp` filesystems, configure **ONE** of the following persistent cloud stores in your Vercel Environment Variables:
   | Option | Variables to Add | Description |
   | :--- | :--- | :--- |
   | **Vercel KV / Upstash (Recommended)** | `KV_REST_API_URL`<br>`KV_REST_API_TOKEN` | Connect Upstash Redis REST or Vercel KV with zero external dependencies. |
   | **Turso Cloud SQLite** | `TURSO_DATABASE_URL`<br>`TURSO_AUTH_TOKEN` | Free distributed SQLite database in the cloud. |
   | **PostgreSQL (Neon / Supabase)** | `DATABASE_URL` | Standard cloud PostgreSQL connection string. |

5. **Click Deploy**:
   Vercel will build and assign you a live HTTPS domain, such as:
   `https://tgz-lifesteal-backend.vercel.app`

---

## Method 2: Deploy via Vercel CLI

If you have Node.js installed on your computer, you can deploy directly from your terminal:

```bash
# 1. Open the backend directory
cd C:\Users\hp\Downloads\MC-App-main\backend

# 2. Run Vercel CLI (or npx vercel)
npx vercel
```

- Follow the prompts to log in and select your team.
- When asked "Link to existing project?", select **No**.
- When asked "In which directory is your code located?", press Enter (for current directory `./`).
- To deploy to production:
```bash
npx vercel --prod
```

---

## Verifying Your Vercel Website

Once deployed, visit your Vercel URL in your browser:
- `https://your-project.vercel.app/` -> Opens public TGZ Lifestyle SMP website directly.
- `https://your-project.vercel.app/api/health` -> `{"status":"ok","service":"TGZ Lifestyle Community API"}`
- `https://your-project.vercel.app/api/leaderboard` -> Returns current live leaderboard & server telemetry.
- `https://your-project.vercel.app/api/store/ranks` -> Returns ranks and prices.
- `https://your-project.vercel.app/api/store/coins` -> Returns coin exchange pricing.

---

## Accessing Your Public Community Website

1. Once deployed, open your Vercel URL in your browser:
   ```text
   https://your-project.vercel.app/
   ```
2. The homepage opens directly for everyone without requiring login or signup.
3. Visitors can immediately view Minecraft server status, Java & Bedrock IPs, ranks, store, coin exchange, rewards, and leaderboards.

---

## Connecting Minecraft Server Plugin / Ingestion

To push real-time player kills, deaths, playtime, and hearts from your Minecraft server:
- Send `POST https://your-project.vercel.app/api/minecraft/report-stats`
- Include header: `X-Plugin-Key: tgz_plugin_sec_99a8b7c6d5e4f3a2`
