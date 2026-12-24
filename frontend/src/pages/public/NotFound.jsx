/* Shown for any address this site does not have, including QR codes printed by the previous
   website. Static on purpose: no sign-in and no API call. */
import { useEffect } from 'react';
import { Link } from 'react-router-dom';

export default function NotFound() {
  useEffect(() => { document.title = 'Page not found · IGI'; }, []);
  return (
    <div className="cert-page cert-missing">
      <h1>404: This page does not exist</h1>
      <p>This certificate or page was not found in our current system.</p>
      <p><Link to="/verify-report">Verify a report number</Link></p>
    </div>
  );
}
