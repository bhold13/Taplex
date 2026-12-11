import Link from "next/link";

export default function ProfileNotFound() {
  return (
    <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 24, background: "#050505" }}>
      <section style={{ width: "min(100%, 430px)", textAlign: "center", padding: "42px 24px", border: "1px solid #3a2d16", borderRadius: 18, background: "#0b0a08" }}>
        <div style={{ color: "#d6a84e", fontSize: 13, fontWeight: 800, letterSpacing: ".22em" }}>TAPLEX</div>
        <h1 style={{ margin: "20px 0 10px", color: "#f4eadb", fontFamily: "Georgia, serif", fontSize: 32, fontWeight: 400 }}>Profile unavailable</h1>
        <p style={{ margin: "0 auto 24px", maxWidth: 320, color: "#a79d90", lineHeight: 1.6 }}>
          This profile may be unpublished or its link may have changed. Ask the owner for their latest TapLex link.
        </p>
        <Link href="/" style={{ minHeight: 46, display: "inline-flex", alignItems: "center", justifyContent: "center", padding: "0 20px", borderRadius: 8, color: "#080705", background: "#d6a84e", fontWeight: 800, textDecoration: "none" }}>
          Go to TapLex
        </Link>
      </section>
    </main>
  );
}
