export type VerifiedState="Verified Authentic"|"Secure Tap Verified"|"Membership Verified"|"Product Authentic"|"Authentication Failed"|"Security Check Unavailable";
/** Render only from a trusted server-side authorization result, never a query flag. */
export default function TapLexVerified({state}:{state:VerifiedState}) {
 const failed=state==="Authentication Failed"||state==="Security Check Unavailable";
 return <span className={`taplex-verified ${failed?"unavailable":""}`} role="status"><b>TAPLEX {failed?"SECURE":"VERIFIED"}</b><span>{state}</span></span>;
}
