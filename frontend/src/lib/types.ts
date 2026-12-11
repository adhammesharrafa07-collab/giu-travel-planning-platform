export type User = {
  id: string;
  name: string;
  email?: string;
  createdAt?: string;
  role?: string;
  status?: string;
};

export type PostStatus = "draft" | "published";
export type PostImage = { imageUrl: string; publicId: string | null };
export type Post = {
  _id: string;
  /** Set when a moderator hid the post (GEN-10); only its author and admins can still open it. */
  isHidden?: boolean;
  title: string;
  content: string;
  excerpt?: string;
  tags: string[];
  status: PostStatus;
  images: PostImage[];
  createdAt: string;
  updatedAt?: string;
  likeCount?: number;
  commentCount?: number;
  authorId: string | User;
  itineraryId?: string | { _id?: string; title?: string; visibility?: string } | null;
};

export type Comment = {
  _id: string;
  postId: string;
  authorId: string | User;
  content: string;
  createdAt: string;
  updatedAt?: string;
};

export type Page<T> = {
  items: T[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
};

export function authorOf(value: string | User | null | undefined): User | null {
  if (!value || typeof value === "string") return null;
  return value;
}

export function idOf(value: string | User): string {
  return typeof value === "string" ? value : value.id ?? (value as User & { _id?: string })._id ?? "";
}
