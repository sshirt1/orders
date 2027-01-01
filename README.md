# Orders

A private list of our online orders and when they arrive. Lives at https://orders.jamesgames.online (GitHub Pages; the address is in `CNAME`), data saved in Supabase behind a login.

- `parse.js` reads order emails, tracking pages and Reminders exports. New stores are added here.
- `app.js`, `index.html`, `style.css` are the site.
- `schema.sql` is the database setup and access rules.
- `node tests/parse.test.cjs` checks the reader. Test orders are made up: never add real orders or emails to this repo, it is public.

## Email inbox

`supabase/functions/orders-inbox/index.ts` receives forwarded emails from Resend, checks they really came from Resend, reads them with `parse.js`, and adds or updates orders. Senders not listed under People are held, never added. After changing `parse.js`, redeploy the function pointing at the new commit. Test with `deno run -A tests/inbox.test.ts`.
