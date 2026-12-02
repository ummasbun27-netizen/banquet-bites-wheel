<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->
## Application architecture

- Use the existing Lovable Vite wrapper to select Nitro deployment targets; let each Nitro preset generate its server routing so SSR, server functions, and public APIs stay on the same handler.

- Keep menu management at `/dashboard`; menu item/category functions use the publishable key with menu-table RLS, while comments, wheel admin, prize codes and photo uploads go through `managementDb` (src/lib/admin-middleware.ts, service role) because their tables/storage are locked to anon. managementDb also verifies the caller's bearer token with the auth server and allows any confirmed user in the backend user list (public sign-up is disabled and /login is email + password only, so only owner-added accounts exist; never re-enable sign-up without adding an allow-list), so every management function is gated in one place; /dashboard is ssr:false (session lives in the browser), redirects to /login when signed out, and asks getAdminAccess to show a not-allowed screen.
- Keep the guest menu at `/` and filter out unavailable products in its server function; the QR code must target this public menu, never the management or sign-in page.
- Resolve QR destinations to the current public origin, with the verified deployment URL as the editor-preview fallback; this prevents printed codes from pointing to an editor sign-in wall.
- Project was imported from GitHub (banquet-bites-decision-wheel, earlier morsel-meetup-wheel); the menu data lives in Lovable Cloud tables menu_categories and menu_items.
- Uploaded product photos go through the uploadMenuPhoto server function (type, size and magic-byte checks, server-made name) into the private menu-photos storage bucket, which has no public read or write rule, and are served only through /api/public/menu-photo/$name with the server admin client (storage has no public read rule); the workspace blocks public buckets, and this keeps menu data small.
- Guest comments live in guest_comments; anon may only INSERT unread 1-1000 char messages, and only management functions read, mark or delete them (menu_reviews is locked and deprecated).
- Lucky wheel settings live in wheel_settings (no anon/authenticated read, so daily prize limits stay private) and are edited only in the /dashboard Çark tab; guests read display fields only via /api/public/wheel-config, which uses the server admin client, while /api/public/wheel-spin calls spin_wheel_guest() with the service role, using an httpOnly device cookie for the per-device daily limit, a loose per-IP hourly cap, and a one-time prize code stored in wheel_claims; the browser spin counter only drives button text. Daily-limit prizes are paced inside spin_wheel() by wheel_prize_ceiling() (equal release slots across wheel_settings open_minute/close_minute) and wheel_prize_chance() (remaining copies / spins still expected, from today's pace or the 7-day average); the same formulas are mirrored in wheel-schema.ts for tests, plus a global gap between real prizes from wheel_prize_gap() (one hour, shortened only when the remaining limited prizes would not fit before closing; measured from the latest wheel_claims row, so unverified codes count) a small fixed chance for other unlimited non-miss prizes, and, when nothing else wins, a fixed miss share with back-to-back misses paced by wheel_miss_repeat_chance() (state in wheel_settings last_spin_miss/miss_pairs) and the one consolation prize (prize flag f) otherwise, whose codes do not reset the gap; so change both together. On top of that, spin_wheel_guest() forces a miss (no code) for a device whose previous spin today won anything (wheel_spins.last_won), so one phone never wins twice in a row.
- Social accounts: guests read only linked rows (id, url, position) through the publishable client; the dashboard reads every row via managementDb, so the public policy never needs USING (true).
<!-- AGENT-MEMORY:BEGIN -->
- Render the guest wheel inside the menu with shared design components and load its public settings when the menu mounts; avoiding an iframe removes an extra document load and preserves the app's appearance. Keep prize selection on the existing server endpoint.
<!-- AGENT-MEMORY:END -->

- Guest prize codes are also kept in the browser (src/lib/saved-prizes.ts, local day only) purely for display; the server wheel_claims row stays the source of truth for validity.
- The router hands the server-loaded query cache to the browser (react-router-ssr-query, wrapQueryClient false because __root renders QueryClientProvider) and queries default to a 60s staleTime; this stops a second fetch right after SSR, so mutations must invalidate the keys they change.
- Keep wheel audio unlocking, availability reporting, and the shared gain/compressor chain in wheel-fx; gesture handlers unlock synchronously so mobile browsers allow playback.
