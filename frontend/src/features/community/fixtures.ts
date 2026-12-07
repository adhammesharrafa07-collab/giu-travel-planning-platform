import type { Comment, Post, User } from "@/lib/types";

export const demoAuthors: User[] = [
  { id: "u-1001", name: "Mariam Hassan", email: "mariam.hassan@example.com", createdAt: "2026-02-12T10:00:00.000Z" },
  { id: "u-1002", name: "Omar Nabil", email: "omar.nabil@example.com", createdAt: "2026-03-04T10:00:00.000Z" },
  { id: "u-1010", name: "Farah Tarek", email: "farah.tarek@example.com", createdAt: "2026-04-19T10:00:00.000Z" },
];

export const demoPosts: Post[] = [
  {
    _id: "demo-cairo-morning",
    title: "Cairo before the city wakes up",
    content: "The best hour in Cairo is the one before the traffic starts. We walked from Bab Zuweila toward the old market as shutters opened and the first cups of tea appeared on the counters.\n\nTake the side streets slowly, carry water, and leave room for breakfast. The city feels generous when you give it time.",
    tags: ["cairo", "slow-travel", "food"], status: "published", images: [],
    createdAt: "2026-11-26T08:30:00.000Z", likeCount: 18, commentCount: 2, authorId: demoAuthors[0]!,
  },
  {
    _id: "demo-sinai-trail",
    title: "A quiet weekend in the Sinai foothills",
    content: "We planned one night and stayed for three. The trail above the village is easy to follow with a local guide, and the evening sky does the rest. Pack layers: the temperature drops quickly after sunset.\n\nAsk your host about water before setting out and keep the route flexible if the wind picks up.",
    tags: ["sinai", "hiking", "weekend"], status: "published", images: [],
    createdAt: "2026-11-22T12:00:00.000Z", likeCount: 31, commentCount: 1, authorId: demoAuthors[1]!,
  },
  {
    _id: "demo-alexandria-tram",
    title: "Let the Alexandria tram choose the afternoon",
    content: "We picked a stop at random and spent the afternoon walking back toward the sea. A small bakery, a shaded square, and a bookshop we would never have found by car became the whole plan.\n\nKeep a little cash for the ride and check the return timetable before you wander too far.",
    tags: ["alexandria", "city-walk", "coast"], status: "published", images: [],
    createdAt: "2026-11-19T09:15:00.000Z", likeCount: 12, commentCount: 1, authorId: demoAuthors[2]!,
  },
  {
    _id: "demo-luxor-ferry",
    title: "Crossing the Nile at the end of the day",
    content: "On the west bank, the last ferry is a small ritual. The light turns the river bronze, the boat fills with people heading home, and the east bank slowly comes into view.\n\nGo for the crossing, stay for the walk, and keep your camera away until you are safely on board.",
    tags: ["luxor", "egypt", "local-tips"], status: "published", images: [],
    createdAt: "2026-11-15T16:00:00.000Z", likeCount: 24, commentCount: 0, authorId: demoAuthors[0]!,
  },
];

export const demoComments: Comment[] = [
  { _id: "demo-comment-1", postId: "demo-cairo-morning", authorId: demoAuthors[1]!, content: "The tea stop near the gate is worth the detour.", createdAt: "2026-11-26T09:10:00.000Z" },
  { _id: "demo-comment-2", postId: "demo-cairo-morning", authorId: demoAuthors[2]!, content: "Going early made all the difference for us too.", createdAt: "2026-11-26T10:05:00.000Z" },
  { _id: "demo-comment-3", postId: "demo-sinai-trail", authorId: demoAuthors[0]!, content: "Did you arrange the guide in town or ahead of time?", createdAt: "2026-11-22T13:20:00.000Z" },
  { _id: "demo-comment-4", postId: "demo-alexandria-tram", authorId: demoAuthors[1]!, content: "The random-stop afternoons are the best ones.", createdAt: "2026-11-19T10:00:00.000Z" },
];
