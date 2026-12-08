import { redirect, Link } from "react-router";
import { APP_NAME } from "../../app-config";
import styles from "./styles.module.css";

export const loader = async ({ request }) => {
  const url = new URL(request.url);

  // Shopify opens the app URL with ?shop=... ; send those visits into the
  // app, where Shopify's authentication takes over.
  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  // Merchants install and open the app from Shopify, so this public page
  // never asks for a shop domain (Shopify App Store requirement 2.3.1).
  return null;
};

export default function App() {
  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>{APP_NAME}</h1>
        <p className={styles.text}>
          Get an email the moment a product runs low, so you can restock before
          you sell out.
        </p>
        <ul className={styles.list}>
          <li>
            <strong>Email alerts</strong>. Get notified automatically when a
            product&apos;s stock reaches your threshold.
          </li>
          <li>
            <strong>Low stock dashboard</strong>. See every item that needs
            restocking in one place.
          </li>
          <li>
            <strong>Your threshold</strong>. Choose the stock level that counts
            as &quot;low&quot; for your store.
          </li>
        </ul>
        <Link to="/privacy">Privacy policy</Link>
      </div>
    </div>
  );
}
