export function authorAttribution(authorName?: string | null, authorStatus?: string | null) {
  if (authorStatus?.toLowerCase() === 'deactivated' || authorName?.trim().toLowerCase() === 'deleted user') return 'Deleted user';
  return authorName?.trim() || 'Traveler';
}

export function AuthorAttribution({ name, status }: { name?: string | null; status?: string | null }) {
  const deleted = status?.toLowerCase() === 'deactivated' || name?.trim().toLowerCase() === 'deleted user';
  return <span className={deleted ? 'author-attribution deleted-author' : 'author-attribution'}>{authorAttribution(name, status)}</span>;
}
