import Link from 'next/link';
import type { ReactNode } from 'react';

export function AccountFrame({ eyebrow, title, description, children, footer }: {
  eyebrow: string; title: string; description: string; children: ReactNode; footer: ReactNode;
}) {
  return <main className="account-page">
    <section className="account-story" aria-label="GIU Travel">
      <Link className="account-brand" href="/"><span className="account-brand-mark">✦</span><span><b>GIU Travel</b><small>PLAN WITH PURPOSE</small></span></Link>
      <div className="account-story-copy"><span className="account-kicker">YOUR NEXT CHAPTER</span><h1>Make room for<br /><em>somewhere new.</em></h1><p>Plan a trip, keep your details close, and pick up right where you left off.</p><div className="account-story-art" aria-hidden="true"><span className="art-sun"/><span className="art-hill hill-back"/><span className="art-hill hill-front"/><span className="art-route">✦ ─ ─ ─ ✦</span><span className="art-caption">CAIRO · EVERYWHERE</span></div></div>
      <p className="account-story-foot">Thoughtful travel starts here.</p>
    </section>
    <section className="account-content"><div className="account-form-wrap"><div className="account-form-heading"><span className="account-kicker">{eyebrow}</span><h2>{title}</h2><p>{description}</p></div>{children}<div className="account-form-footer">{footer}</div></div><small className="account-privacy-note">Your account is protected with secure, cookie-based sign-in.</small></section>
  </main>;
}
