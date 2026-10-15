import { redirect, Form, Link, useLoaderData } from "react-router";
import { login } from "../../shopify.server";
import { APP_NAME } from "../../app-config";
import styles from "./styles.module.css";

export const loader = async ({ request }) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { showForm: Boolean(login) };
};

export default function App() {
  const { showForm } = useLoaderData();

  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>{APP_NAME}</h1>
        <p className={styles.text}>
          Get an email the moment a product runs low, so you can restock before
          you sell out.
        </p>
        {showForm && (
          <Form className={styles.form} method="post" action="/auth/login">
            <label className={styles.label}>
              <span>Shop domain</span>
              <input className={styles.input} type="text" name="shop" />
              <span>e.g: my-shop-domain.myshopify.com</span>
            </label>
            <button className={styles.button} type="submit">
              Log in
            </button>
          </Form>
        )}
        <ul className={styles.list}>
          <li>
            <strong>Email alerts</strong>. Get notified automatically when a
            product&apos;s stock drops below your threshold.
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
