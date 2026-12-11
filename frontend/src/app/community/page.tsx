import Link from "next/link";
import { loadCommunityPosts } from "@/features/community/server";
import { CommunityBrowser } from "@/components/community-browser";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Travel stories from the community",
  description: "Browse, search, and share travel stories, useful local tips, and field notes from the GIU Travel community.",
};

type Props = { searchParams: Promise<{ tag?: string }> };

export default async function CommunityPage({ searchParams }: Props) {
  const initial = await loadCommunityPosts();
  const { tag } = await searchParams;
  return <main className="page-wrap">
    <section className="hero-panel">
      <div className="hero-copy">
        <p className="eyebrow">The travel journal</p>
        <h1>Stories from<br /><em>the way there.</em></h1>
        <p className="hero-description">Find notes from the road, useful local tips, and the little details that make a trip yours.</p>
        <div className="hero-actions"><Link className="button button-dark" href="/my/posts/new">Share a story <span aria-hidden="true">↗</span></Link><span className="hero-note">Made by travelers, for travelers</span></div>
      </div>
      <div className="hero-art" aria-label="Illustration of a sunny destination and travel journal" role="img">
        <div className="sun" /><div className="hill hill-back" /><div className="hill hill-front" /><div className="arch"><span /></div><div className="art-stamp">FIELD<br />NOTES<br /><b>№ 07</b></div>
        <div className="art-caption">Somewhere<br />worth the detour</div>
      </div>
    </section>
    <CommunityBrowser initial={initial} initialTag={tag ?? ""} />
  </main>;
}
