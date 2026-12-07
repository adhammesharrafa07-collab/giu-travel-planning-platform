# Member 6 itinerary workflows

- `/itineraries` lists a traveler's own plans and starts a new plan.
- `/itineraries/:id` edits a plan, manages days and expenses, and starts hotel or flight searches.
- `/itineraries/explore` searches public plans. Public detail is at `/itineraries/explore/:id`.

Run the frontend in its default demo mode to try the workflow with the preview traveler account from the sign-in page. Changes reset on refresh. Demo budget totals use original amounts when the preferred currency requires conversion.

Live mode uses the cookie session and the backend's existing itinerary, media, budget, hotel, flight, and reporting endpoints. It requires the backend changes in this branch.

- `GET /itineraries` accepts `sortBy=updatedAt`. Public search accepts `duration` as an exact number of itinerary days.
- Activity create and update accept optional `cost: { amount, currency }`. On update, omitting cost preserves it, and `cost: null` removes it. The server owns the resulting Activities budget entry and returns its `activityId`. Clone remaps the linked IDs.
- Intercity transport accepts an optional `mode` for compatibility with older records. The editor requires the mode when saving.
- Public detail returns the visible author's display name. A clone also includes its original author's display name where available.
- Hotel search supplies the city-group day, guests, and rooms to the itinerary hotel endpoint. Flight search uses the first city's seeded airports and prefills the existing traveler flight search with the itinerary dates.
