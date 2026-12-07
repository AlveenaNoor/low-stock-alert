import { APP_NAME } from "../app-config";

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Builds the low stock alert email. Returns a plain-text version as well as
// HTML, for email clients that don't show HTML.
export function lowStockAlertEmail({ shop, productName, quantity, threshold }) {
  // eslint-disable-next-line no-undef
  const appUrl = `https://${shop}/admin/apps/${process.env.SHOPIFY_API_KEY}`;
  const settingsUrl = `${appUrl}/app/settings`;
  const isOut = quantity <= 0;
  const stockText = isOut
    ? "Out of stock"
    : `${quantity} ${quantity === 1 ? "unit" : "units"} left`;

  const subject = isOut
    ? `Out of stock: ${productName}`
    : `Low stock: ${productName}`;

  const text = [
    `${productName} is running low.`,
    "",
    `Stock across all locations: ${stockText}`,
    `Your threshold: ${threshold}`,
    "",
    `Open the dashboard: ${appUrl}`,
    "",
    `You're getting this because ${APP_NAME} is installed on ${shop}.`,
    `Change alert settings: ${settingsUrl}`,
  ].join("\n");

  const name = escapeHtml(productName);
  // StockNudge palette: red for out of stock, amber for low stock.
  const pill = isOut
    ? "background:#FEF2F2;color:#DC2626;border:1px solid #FECACA;"
    : "background:#FFFBEB;color:#D97706;border:1px solid #FDE68A;";
  const pillStyle = `display:inline-block;padding:2px 10px;border-radius:999px;${pill}`;

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1E293B;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8FAFC;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #E2E8F0;border-radius:12px;overflow:hidden;">
            <tr>
              <td style="padding:18px 24px;background:#2563EB;border-bottom:3px solid #0D9488;font-size:15px;font-weight:700;color:#ffffff;">
                ${escapeHtml(APP_NAME)}
              </td>
            </tr>
            <tr>
              <td style="padding:24px;">
                <p style="margin:0 0 8px;"><span style="${pillStyle}font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;">
                  ${isOut ? "Out of stock" : "Low stock"}
                </span></p>
                <h1 style="margin:0 0 20px;font-size:20px;line-height:1.3;color:#1E293B;">${name}</h1>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EFF6FF;border-radius:8px;">
                  <tr>
                    <td style="padding:14px 16px;font-size:14px;color:#64748B;">In stock (all locations)</td>
                    <td align="right" style="padding:14px 16px;font-size:14px;font-weight:600;"><span style="${pillStyle}">${escapeHtml(stockText)}</span></td>
                  </tr>
                  <tr>
                    <td style="padding:0 16px 14px;font-size:14px;color:#64748B;">Your threshold</td>
                    <td align="right" style="padding:0 16px 14px;font-size:14px;font-weight:600;color:#1E293B;">${threshold}</td>
                  </tr>
                </table>
                <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:24px;">
                  <tr>
                    <td style="border-radius:8px;background:#2563EB;">
                      <a href="${escapeHtml(appUrl)}" style="display:inline-block;padding:12px 20px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;">Open dashboard</a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 24px;border-top:1px solid #E2E8F0;font-size:12px;line-height:1.5;color:#64748B;">
                You're getting this because ${escapeHtml(APP_NAME)} is installed on ${escapeHtml(shop)}.
                <a href="${escapeHtml(settingsUrl)}" style="color:#2563EB;">Change alert settings</a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}
