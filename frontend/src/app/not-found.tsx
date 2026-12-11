import Link from 'next/link';

export default function NotFound() {
  return <main className="gt-notfound">
    <span className="gt-kicker">PAGE NOT FOUND</span>
    <h1>We couldn’t find that page.</h1>
    <p>The link may be wrong, or the content was removed or is private.</p>
    <Link href="/" className="gt-button">Back to home</Link>
  </main>;
}
