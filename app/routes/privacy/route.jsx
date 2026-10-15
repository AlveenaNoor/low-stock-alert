import { Link, useLoaderData } from "react-router";
import { APP_NAME } from "../../app-config";
import styles from "./styles.module.css";

const LAST_UPDATED = "October 15, 2026";

export const meta = () => [{ title: `Privacy Policy | ${APP_NAME}` }];

export const loader = async () => {
  // eslint-disable-next-line no-undef
  const contactEmail = process.env.SUPPORT_EMAIL || process.env.GMAIL_USER || "";
  return { contactEmail };
};

const HIGHLIGHTS = [
  {
    tone: "info",
    title: "What we store",
    text: "Your store domain, alert email, threshold and alert history. Nothing else.",
    icon: (
      <>
        <ellipse cx="12" cy="5" rx="8" ry="3" />
        <path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5" />
        <path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
      </>
    ),
  },
  {
    tone: "success",
    title: "What we never touch",
    text: "No customer data, no orders, no payments. We never change your store.",
    icon: (
      <>
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        <path d="m9 12 2 2 4-4" />
      </>
    ),
  },
  {
    tone: "warning",
    title: "When it's deleted",
    text: "About 48 hours after you uninstall, all your data is erased.",
    icon: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
  },
];

export default function Privacy() {
  const { contactEmail } = useLoaderData();

  return (
    <div className={styles.wrapper}>
      <header className={styles.topbar}>
        <Link to="/" className={styles.brand}>
          <span className={styles.logo} aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
              <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
            </svg>
          </span>
          {APP_NAME}
        </Link>
      </header>

      <section className={styles.hero}>
        <p className={styles.eyebrow}>Legal</p>
        <h1 className={styles.title}>Privacy Policy</h1>
        <p className={styles.lead}>
          {APP_NAME} emails you when a product&apos;s stock runs low. Here&apos;s
          exactly what data it uses to do that, and nothing more.
        </p>
        <p className={styles.updated}>Last updated: {LAST_UPDATED}</p>
      </section>

      <main className={styles.main}>
        <h2 className={styles.srOnly}>At a glance</h2>
        <div className={styles.highlights}>
          {HIGHLIGHTS.map((item) => (
            <div key={item.title} className={`${styles.highlight} ${styles[item.tone]}`}>
              <span className={styles.iconWrap}>
                <svg
                  className={styles.icon}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  {item.icon}
                </svg>
              </span>
              <h3>{item.title}</h3>
              <p>{item.text}</p>
            </div>
          ))}
        </div>

        <article className={styles.card}>
          <p>
            {APP_NAME} (&quot;the app&quot;, &quot;we&quot;) sends Shopify
            merchants an email when a product&apos;s stock drops below a level
            they choose. This policy explains what information the app collects
            when you install it, how it&apos;s used, and how it&apos;s deleted.
          </p>

          <section className={styles.section}>
            <h2><span className={styles.num}>1</span>Information we collect</h2>
            <p>When you install the app, we store:</p>
            <ul>
              <li>
                <strong>Your store&apos;s Shopify domain</strong> (for example,
                your-store.myshopify.com), to know which store the data belongs
                to.
              </li>
              <li>
                <strong>An access token</strong> that Shopify gives the app, so
                it can read your products and inventory levels.
              </li>
              <li>
                <strong>Your alert email address.</strong> By default this is
                your store owner&apos;s email from Shopify. You can change it at
                any time in the app&apos;s Settings.
              </li>
              <li>
                <strong>Your low stock threshold</strong>, the stock level you
                chose.
              </li>
              <li>
                <strong>Alert history</strong>: which inventory items we&apos;ve
                already sent an alert for, and when, so you don&apos;t get the
                same alert twice.
              </li>
            </ul>
            <p>
              The app reads product names and stock levels from your store
              through Shopify&apos;s API to show the dashboard and write alert
              emails. It does not save product data, and it never changes
              anything in your store.
            </p>
          </section>

          <section className={styles.section}>
            <h2><span className={styles.num}>2</span>Information we don&apos;t collect</h2>
            <p>
              The app does not access or store any information about your
              customers, and it does not access your orders or payment
              information.
            </p>
          </section>

          <section className={styles.section}>
            <h2><span className={styles.num}>3</span>How we use your information</h2>
            <p>
              We use this information only to run the app: to show your low
              stock dashboard and to email you when stock runs low. We don&apos;t
              sell or rent your information, use it for advertising, or share it
              with anyone except the services the app needs to run:
            </p>
            <ul>
              <li>
                <strong>Hosting and database providers</strong>, which run the
                app and store the information listed above.
              </li>
              <li>
                <strong>An email delivery provider</strong>, which sends the
                alert emails to your alert email address.
              </li>
            </ul>
          </section>

          <section className={styles.section}>
            <h2><span className={styles.num}>4</span>How long we keep your information</h2>
            <p>
              When you uninstall the app, its access to your store is removed
              right away. About 48 hours after you uninstall, Shopify asks us to
              erase your store&apos;s data, and we then delete your settings,
              alert email and alert history.
            </p>
          </section>

          <section className={styles.section}>
            <h2><span className={styles.num}>5</span>Your rights</h2>
            <p>
              You can change your alert email at any time in the app&apos;s
              Settings. To ask what information we hold about your store, or to
              have it deleted, contact us using the email below.
            </p>
          </section>

          <section className={styles.section}>
            <h2><span className={styles.num}>6</span>Changes to this policy</h2>
            <p>
              If we change this policy, we&apos;ll update it on this page and
              change the &quot;Last updated&quot; date above.
            </p>
          </section>
        </article>

        <aside className={styles.contact}>
          <div>
            <h2>Questions about your data?</h2>
            <p>Email us and we&apos;ll be happy to help.</p>
          </div>
          {contactEmail ? (
            <a className={styles.contactButton} href={`mailto:${contactEmail}`}>
              {contactEmail}
            </a>
          ) : (
            <p>Contact us through the app&apos;s listing on the Shopify App Store.</p>
          )}
        </aside>
      </main>

      <footer className={styles.footer}>
        © {new Date().getFullYear()} {APP_NAME}
      </footer>
    </div>
  );
}
