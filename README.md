# Stocknudge-Low Stock Alert

A Shopify app that emails merchants when a product's stock reaches a threshold they choose (at or below it).

## Features

- **Email alerts:** one email when an item's total stock (across all locations) reaches the threshold or lower. With a threshold of 5, stock of 5 triggers an alert. It doesn't repeat while the item stays at or below the threshold; it can alert again once the item is restocked above the threshold, or the merchant changes the threshold.
- **Low stock dashboard:** lists every tracked item at or below the threshold, lowest stock first, plus where alerts are sent.
- **Settings:** the threshold (1–1,000) and the alert email. The email defaults to the store owner's email.

## Tech stack

| Part | What we use |
|---|---|
| App framework | [React Router](https://reactrouter.com/) with the [Shopify app package](https://shopify.dev/docs/api/shopify-app-react-router) |
| Admin UI | [Polaris web components](https://shopify.dev/docs/api/app-home/polaris-web-components) |
| Database | PostgreSQL on [Neon](https://neon.com/), through [Prisma](https://www.prisma.io/) |
| Email | [Resend](https://resend.com/) |
| Hosting | Docker image, set up for [Render](https://render.com/) in `render.yaml` |

## Environment variables

Never commit real values. Locally they go in `.env` (ignored by Git). In production they go in the hosting dashboard.

| Variable | Purpose | Where the value comes from | Local `.env`? | Production? |
|---|---|---|---|---|
| `DATABASE_URL` | Pooled database connection the app uses while running | Neon → project → **Connect** → "Connection pooling" on | Yes | Yes |
| `DIRECT_URL` | Direct (unpooled) connection, used only by Prisma migrations | Neon → **Connect** → "Connection pooling" off | Yes | Yes |
| `RESEND_API_KEY` | Lets the app send email through Resend | Resend → **API Keys** → create a "Sending access" key | Yes | Yes |
| `MAIL_FROM` | Sender shown on alert emails, e.g. `Stocknudge <alerts@stocknudge.app>` | Any address on a domain verified in Resend | Yes | Yes |
| `SUPPORT_EMAIL` | Contact address shown on the privacy page | An inbox you read, e.g. `support@stocknudge.app` | Optional | Yes |
| `SHOPIFY_API_KEY` | The app's Client ID | Shopify Dev Dashboard → your app → **Settings** | No (the CLI sets it) | Yes |
| `SHOPIFY_API_SECRET` | The app's Client secret | Same place as the API key | No (the CLI sets it) | Yes |
| `SHOPIFY_APP_URL` | The app's public address, e.g. `https://app.stocknudge.app` | Your domain | No (the CLI sets it) | Yes |
| `SCOPES` | Shopify permissions: `read_products,read_inventory` | `shopify.app.toml` | No (the CLI sets it) | Yes |
| `NODE_ENV` | Set to `production` on the server | Fixed value | No | Yes |
| `PORT` | Port the server listens on | Set automatically by Render | No | Automatic |

`SHOP_CUSTOM_DOMAIN` is optional and only needed for Shopify Plus custom admin domains. `HOST` and `FRONTEND_PORT` are set by the Shopify CLI during development only.

### Why two database URLs?

Neon's pooled address shares a small number of real connections between many requests, which suits a running app. Prisma's migration tool needs a direct connection to change tables, so it uses `DIRECT_URL`.

## Local development

Requirements: Node.js 20.19+ (22 or 24 recommended) and the [Shopify CLI](https://shopify.dev/docs/apps/tools/cli).

1. Install dependencies:

   ```shell
   npm install
   ```

2. Create `.env` with `DATABASE_URL`, `DIRECT_URL`, `RESEND_API_KEY`, `MAIL_FROM` and optionally `SUPPORT_EMAIL` (see the table above). Use a **development** Neon database, not the production one.

3. Start the app (this also applies any new database migrations):

   ```shell
   npm run dev
   ```

The Shopify CLI connects to the app in `shopify.app.toml` (the development app) and installs it on your development store.

## Email setup (Resend)

Resend only delivers to other people once the sender's domain is verified. With the test sender `onboarding@resend.dev`, emails only reach the Resend account owner's own address.

1. In Resend, open **Domains → Add domain** and add `stocknudge.app`.
2. Add the DNS records Resend shows to Cloudflare (**DNS → Records**), with the proxy set to **DNS only**.
3. Click **Verify** in Resend and wait for every record to show "Verified".
4. Set `MAIL_FROM` to `Stocknudge <alerts@stocknudge.app>`.

## Production deployment

1. **Database:** create a separate Neon project for production. Copy its pooled and direct connection strings.
2. **Shopify:** create a separate production app (see below) and copy its Client ID and secret.
3. **Hosting:** in Render, choose **New → Blueprint**, select this repository, and fill in the secret values it asks for. `render.yaml` sets the Docker build, the `/health` check and the `app.stocknudge.app` domain.
4. **Domain:** in Cloudflare, add the `CNAME` record Render shows for `app.stocknudge.app`.
5. **Shopify config:** set `application_url` and `redirect_urls` in the production config to `https://app.stocknudge.app`, then run `shopify app deploy --config production`.

Each deploy builds the Docker image. When the container starts it runs `prisma migrate deploy` (applies new migrations only) and then the server.

To test the Docker image locally (needs [Docker Desktop](https://www.docker.com/products/docker-desktop/)):

```shell
docker build -t stocknudge .
docker run --rm -p 3000:3000 --env-file .env -e SHOPIFY_API_KEY=x -e SHOPIFY_API_SECRET=x -e SHOPIFY_APP_URL=http://localhost:3000 stocknudge
# then open http://localhost:3000/health — it should show "ok"
```

## Shopify development vs production

| | Development | Production |
|---|---|---|
| Shopify app | `Stocknudge-Low Stock Alert` (current app) | A separate app, e.g. `Stocknudge` |
| Config file | `shopify.app.toml` | `shopify.app.production.toml` |
| URL | Temporary tunnel, set by `shopify app dev` | `https://app.stocknudge.app` |
| Database | Development Neon database | Production Neon database |
| Stores | Development stores | Real merchants |

Create the production app with `shopify app config link`, choose **Create a new app**, and name the config `production`. This leaves the development app untouched.

## How it works

| Part | File |
|---|---|
| Dashboard | `app/routes/app._index.jsx` |
| Settings page | `app/routes/app.settings.jsx` |
| Settings helper | `app/settings.server.js` |
| Low stock webhook | `app/routes/webhooks.inventory_levels.update.jsx` |
| Email sender | `app/mail.server.js` |
| Email template | `app/emails/low-stock-alert.server.js` |
| Privacy webhooks | `app/routes/webhooks.compliance.jsx` |
| Health check | `app/routes/health.jsx` (`GET /health` returns `ok`) |
| Privacy policy | `app/routes/privacy/route.jsx` |

## Scopes

`read_products` and `read_inventory` only. The app never changes store data.
