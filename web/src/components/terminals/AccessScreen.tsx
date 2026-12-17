import { Link } from "react-router-dom";
import styles from "./AccessScreen.module.css";

/** Shown in place of the Terminals pages for a device that is not paired yet (Remote mode on). */
export function UnpairedScreen() {
  return (
    <section className={styles.screen} aria-labelledby="unpaired-title">
      <h1 id="unpaired-title" className={styles.title}>
        This device isn't paired yet
      </h1>
      <p className={styles.text}>Pair it with your PC to use terminals from here.</p>
      <Link to="/terminals/devices" className="button button-primary">
        Pair this device
      </Link>
    </section>
  );
}

/** Shown in place of the Terminals pages for a device the server does not recognise as the PC while
 *  Remote mode is off. The PC's own browser is always allowed in, so it never sees this; the link is
 *  for a PC user who opened the Ledger through the gateway's address. */
export function RemoteOffScreen() {
  return (
    <section className={styles.screen} aria-labelledby="remote-off-title">
      <h1 id="remote-off-title" className={styles.title}>
        Remote access is off
      </h1>
      <p className={styles.text}>
        Terminals on other devices need Remote mode. Turn it on from Settings on the PC, then reload this page.
      </p>
      <Link to="/" className="button button-primary">
        Back to Live
      </Link>
      <Link to="/settings" className={styles.quiet}>
        Turn on in Settings
      </Link>
    </section>
  );
}
