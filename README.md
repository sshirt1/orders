# Orders

A private list of our online orders and when they arrive. Hosted on GitHub Pages, data saved in Supabase behind a login.

- `parse.js` reads order emails, tracking pages and Reminders exports. New stores are added here.
- `app.js`, `index.html`, `style.css` are the site.
- `schema.sql` is the database setup and access rules.
- `node tests/parse.test.cjs` checks the reader. Test orders are made up: never add real orders or emails to this repo, it is public.
