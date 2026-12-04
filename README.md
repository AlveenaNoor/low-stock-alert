# Stocknudge-Low Stock Alert

A Shopify app that emails merchants when a product's stock drops below a threshold they choose.

## Features

- **Email alerts:** one email when an item's total stock (across all locations) drops below the threshold. It doesn't repeat until the item is restocked.
- **Low stock dashboard:** lists every tracked item below the threshold, lowest stock first.
- **Settings:** set the threshold and the alert email. The email defaults to the store owner's email.

## Tech stack

- [React Router](https://reactrouter.com/) with the [Shopify app package](https://shopify.dev/docs/api/shopify-app-react-router)
- [Polaris web components](https://shopify.dev/docs/api/app-home/polaris-web-components) for the admin UI
- [Prisma](https://www.prisma.io/) for the database
- [Nodemailer](https://nodemailer.com/) for sending emails

## Local development

Requirements: Node.js 20.19+ and the [Shopify CLI](https://shopify.dev/docs/apps/tools/cli).

1. Install dependencies:

   ```shell
   npm install
   ```

2. Create a `.env` file with the email credentials:

   ```
   GMAIL_USER=you@gmail.com
   GMAIL_APP_PASSWORD=your-gmail-app-password
   # Optional: contact email shown on the privacy page (defaults to GMAIL_USER)
   SUPPORT_EMAIL=support@example.com
   ```

3. Start the app:

   ```shell
   npm run dev
   ```

## How it works

| Part | File |
|---|---|
| Dashboard | `app/routes/app._index.jsx` |
| Settings page | `app/routes/app.settings.jsx` |
| Settings helper | `app/settings.server.js` |
| Low stock webhook | `app/routes/webhooks.inventory_levels.update.jsx` |
| GDPR compliance webhooks | `app/routes/webhooks.compliance.jsx` |
| Email sender | `app/mail.server.js` |

## Scopes

`read_products` and `read_inventory` only. The app never changes store data.
