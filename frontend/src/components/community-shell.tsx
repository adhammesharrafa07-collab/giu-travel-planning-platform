import Link from "next/link";
import type { ReactNode } from "react";

export function CommunityShell({ children }: { children: ReactNode }) {
  return <div className="community-shell">
    <header className="site-header">
      <nav className="main-nav" aria-label="Community">
        <Link href="/community">Discover stories</Link>
        <Link href="/my/posts">My stories</Link>
        <Link href="/my/posts/new" className="nav-write">Write a story <span aria-hidden="true">↗</span></Link>
      </nav>
    </header>
    {children}
    <footer className="site-footer"><div><Link href="/community" className="footer-brand">GIU Travel<span>.</span></Link><p>Collect moments. Share the route.</p></div><p>GIU Travel Planning &amp; Booking Platform · Community</p></footer>
  </div>;
}
