# Minecraft Server — Mod & Plugin Suggestions

A small static site for collecting and voting on mod / plugin suggestions for a
Minecraft server. Hosted on **GitHub Pages**, with **Firebase Realtime
Database** as the shared backend so suggestions and votes are visible to
everyone.

## Features

- Submit a suggestion (name, short description, link)
- Up- and downvote any suggestion (one vote per name; click again to clear)
- Comment on any suggestion
- Browse all suggestions, sorted by score / newest / oldest
- Users enter a name once; it's used for suggesting, voting and commenting,
  and remembered in the browser

## Files

| File                  | Purpose                                       |
| --------------------- | --------------------------------------------- |
| `index.html`          | Page layout                                   |
| `styles.css`          | Minecraft-flavoured styling                   |
| `app.js`              | All client logic (Firebase reads/writes)      |
| `firebase-config.js`  | Your Firebase project config — **edit this**  |

## One-time setup

### 1. Create a free Firebase project

1. Go to <https://console.firebase.google.com> and click **Add project**.
2. Give it any name. You can disable Google Analytics if you want.
3. In the left sidebar, open **Build → Realtime Database** and click
   **Create Database**. Pick a region. Start in **test mode** (you'll lock it
   down in step 3).
4. In **Project settings → General**, scroll to *Your apps* and add a **Web
   app** (`</>` icon). Copy the `firebaseConfig` object it shows you.

### 2. Paste the config

Open `firebase-config.js` and replace every `REPLACE_ME` with the value from
your Firebase config. Make sure `databaseURL` is included — if Firebase didn't
show one, look at your Realtime Database page; it's the URL at the top
(e.g. `https://your-project-default-rtdb.firebaseio.com`).

### 3. Lock down the database (recommended)

In **Realtime Database → Rules**, replace the rules with:

```json
{
  "rules": {
    "suggestions": {
      ".read": true,
      ".write": true,
      "$id": {
        ".validate": "newData.hasChildren(['name','description','link','suggestedBy'])",
        "name":        { ".validate": "newData.isString() && newData.val().length <= 80" },
        "description": { ".validate": "newData.isString() && newData.val().length <= 400" },
        "link":        { ".validate": "newData.isString() && newData.val().length <= 500 && newData.val().matches(/^https?:\\/\\//)" },
        "suggestedBy": { ".validate": "newData.isString() && newData.val().length <= 32" },
        "createdAt":   { ".validate": "newData.isNumber() || newData.val() == now" },
        "voteCount":   { ".validate": "newData.isNumber()" },
        "votes": {
          "$voter": { ".validate": "newData.isNumber() && (newData.val() == 1 || newData.val() == -1)" }
        },
        "comments": {
          "$cid": {
            ".validate": "newData.hasChildren(['by','text','createdAt'])",
            "by":        { ".validate": "newData.isString() && newData.val().length <= 32" },
            "text":      { ".validate": "newData.isString() && newData.val().length > 0 && newData.val().length <= 500" },
            "createdAt": { ".validate": "newData.isNumber() || newData.val() == now" },
            "$other":    { ".validate": false }
          }
        },
        "$other":      { ".validate": false }
      }
    }
  }
}
```

These rules allow public read/write but reject malformed data. Without auth
this is the strictest you can get; for a small server it's fine.

### 4. Enable GitHub Pages

1. Push to GitHub.
2. In the repo, go to **Settings → Pages**.
3. Under *Source*, pick **Deploy from a branch**, branch
   `claude/minecraft-suggestion-site-0gFNx` (or whichever you merge to —
   typically `main`), folder `/ (root)`. Save.
4. Wait a minute, then open the URL GitHub gives you.

That's it.

## Notes

- Names are stored in `localStorage` per browser. A user can change their
  name at any time.
- Vote uniqueness is per **lowercased name** — if two players both call
  themselves "Steve", they share one vote. Tell players to use their
  real in-game name.
- The Firebase API key in `firebase-config.js` is **not a secret** — it
  identifies your project, not authorises it. The database rules in step 3
  are what protect your data.
